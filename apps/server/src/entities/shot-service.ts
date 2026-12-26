import type { NamespacedLogger } from '@tkottke90/logger';
import {
  parseShotContent,
  resolveShotCar,
  SCENE_DELAY_MAX_MS,
  SHOT_NAME_MAX,
  SHOTS_MAX,
  type CameraActionResult,
  type LinedUp,
  type RaceState,
  type SavedShot,
  type SessionEvent,
  type ShotComputers,
  type ShotCar,
  type ShotContent,
  type ShotReply,
  type ShotSide,
  type ShotsView,
  type TakeResult,
} from '@iracing-engineer/types';
import type { ShotsDao } from '../dao/shots.dao.js';
import type { CameraService } from './camera-service.js';
import type { ObsService } from './obs-service.js';

/** What the caller's page views: it decides which camera computers may be commanded and what each role means. */
export interface TakeContext {
  /** The clients in the viewed car; none without a live view. */
  allowed: readonly string[];
  race: Pick<RaceState, 'hero' | 'field'>;
  session: SessionEvent | null;
}

export interface ShotServiceOptions {
  dao: Pick<
    ShotsDao,
    'listByUser' | 'save' | 'delete' | 'computers' | 'setComputers' | 'sceneDelay' | 'setSceneDelay'
  >;
  obs: Pick<ObsService, 'viewFor' | 'switchScene'>;
  camera: Pick<CameraService, 'switchCamera'>;
  logger: NamespacedLogger;
  onChange?: (userId: number) => void;
  /** The user chose something on air by hand. */
  onManual?: (userId: number) => void;
  /** How long a scene changed in OBS must hold to count. */
  holdMs?: number;
  tickMs?: number;
  dbTimeoutMs?: number;
}

/** A camera as history keeps it: a car number, or the target iRacing follows. */
export interface Camera {
  car: ShotCar;
  groupName: string;
}

/** `auto`: a rule took it, so it is not the user acting by hand. */
export interface TakeOptions {
  auto?: boolean;
}

interface Entry {
  scene: string | null;
  camera: Camera | null;
  at: number;
}

interface User {
  history: Entry[];
  /** Takes under way: what OBS shows meanwhile is ours, not a change made there. */
  busy: number;
  seen: { scene: string; at: number } | null;
  computers: ShotComputers | null;
  saved: SavedShot[] | null;
  sceneDelayMs: number | null;
  linedUp: LinedUp | null;
  /** When the user last chose something on air by hand (ms). */
  manualAt: number | null;
}

const HISTORY_MAX = 20;
const NONE: ShotComputers = { obs: null, camera: null };
const UNAVAILABLE = 'Saved shots are unavailable: the database did not answer';

const CAMERA_OUTCOMES: Partial<Record<CameraActionResult['outcome'], string>> = {
  disabled: 'Camera control is turned off on that computer',
  driving: 'The driver is in the car',
  timeout: 'No answer from the camera computer',
};

const failed = (reason: string): ShotSide => ({ ok: false, reason });
const sameCamera = (a: Camera | null, b: Camera | null) =>
  a?.groupName === b?.groupName &&
  JSON.stringify(a?.car ?? null) === JSON.stringify(b?.car ?? null);
const sameEntry = (a: Entry, b: Entry) => a.scene === b.scene && sameCamera(a.camera, b.camera);

/**
 * Shots (Docs/Specs/contracts/shots.md): saved per user, taken as a camera command and an OBS switch at once, with the
 * history that Back walks. Nothing here needs a socket, so triggers can take a shot themselves. History is in memory.
 */
export class ShotService {
  private readonly users = new Map<number, User>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly opts: ShotServiceOptions) {}

  start(): void {
    this.timer = setInterval(() => this.tick(), this.opts.tickMs ?? 1000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async view(userId: number): Promise<ShotsView> {
    const user = this.user(userId);
    const computers = await this.computers(userId);
    const savedError = (await this.saved(userId)) ? null : UNAVAILABLE;
    this.observe(userId);
    return {
      saved: user.saved ?? [],
      savedError,
      computers,
      since: user.history.at(-1)?.at ?? null,
      canGoBack: user.history.length > 1,
      linedUp: user.linedUp,
    };
  }

  /** The user's saved shots, kept in memory once read; null while the database cannot be read. */
  async saved(userId: number): Promise<SavedShot[] | null> {
    const user = this.user(userId);
    if (user.saved) return user.saved;
    try {
      const rows = await this.timed(this.opts.dao.listByUser(userId));
      user.saved = rows.flatMap(({ id, name, content }) => {
        const parsed = parseShotContent(content);
        return parsed ? [{ id, name, content: parsed }] : [];
      });
    } catch (err) {
      this.warn('Could not read saved shots', err);
    }
    return user.saved;
  }

  async sceneDelay(userId: number): Promise<number> {
    const user = this.user(userId);
    if (user.sceneDelayMs !== null) return user.sceneDelayMs;
    try {
      user.sceneDelayMs = await this.timed(this.opts.dao.sceneDelay(userId));
    } catch (err) {
      this.warn('Could not read the scene delay', err);
    }
    return user.sceneDelayMs ?? 0;
  }

  async setSceneDelay(userId: number, ms: unknown): Promise<ShotReply> {
    if (!Number.isInteger(ms) || (ms as number) < 0 || (ms as number) > SCENE_DELAY_MAX_MS) {
      return no(`The delay is 0 to ${SCENE_DELAY_MAX_MS} ms`);
    }
    try {
      await this.timed(this.opts.dao.setSceneDelay(userId, ms as number));
    } catch (err) {
      this.warn('Could not save the scene delay', err);
      return no(UNAVAILABLE);
    }
    this.user(userId).sceneDelayMs = ms as number;
    return { ok: true, reason: null };
  }

  /** The chosen computers, as saved. */
  computersOf(userId: number): Promise<ShotComputers> {
    return this.computers(userId);
  }

  manualAt(userId: number): number | null {
    return this.user(userId).manualAt;
  }

  /** Puts a shot in Next on the user's devices, or takes it away. */
  lineUp(userId: number, linedUp: LinedUp | null): void {
    const user = this.user(userId);
    if (user.linedUp === linedUp) return;
    user.linedUp = linedUp;
    this.opts.onChange?.(userId);
  }

  async save(userId: number, request: unknown): Promise<ShotReply> {
    const r = (request ?? {}) as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    const id = Number.isInteger(r.id) ? (r.id as number) : null;
    const content = parseShotContent(r.content);
    if (!name || name.length > SHOT_NAME_MAX) {
      return no(`Name the shot in 1 to ${SHOT_NAME_MAX} characters`);
    }
    if (!content) return no('A shot needs a scene or a camera');
    try {
      if (id === null && (await this.timed(this.opts.dao.listByUser(userId))).length >= SHOTS_MAX) {
        return no(`You can save ${SHOTS_MAX} shots. Delete one first.`);
      }
      const outcome = await this.timed(this.opts.dao.save(userId, id, name, content));
      if (outcome === 'name_taken') return no('You already have a shot with that name');
      if (outcome === 'missing') return no('That shot no longer exists');
    } catch (err) {
      this.warn('Could not save a shot', err);
      return no(UNAVAILABLE);
    }
    this.changedShots(userId);
    return { ok: true, reason: null };
  }

  async delete(userId: number, id: unknown): Promise<ShotReply> {
    if (!Number.isInteger(id)) return no('That shot no longer exists');
    try {
      if (!(await this.timed(this.opts.dao.delete(userId, id as number)))) {
        return no('That shot no longer exists');
      }
    } catch (err) {
      this.warn('Could not delete a shot', err);
      return no(UNAVAILABLE);
    }
    this.changedShots(userId);
    return { ok: true, reason: null };
  }

  /** Chooses the computers shots go to. A change clears the history, so Back never crosses computers. */
  async setComputers(
    userId: number,
    request: unknown,
    allowed: readonly string[],
  ): Promise<ShotReply> {
    const r = (request ?? {}) as Record<string, unknown>;
    const idOrNull = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
    const next = { obs: idOrNull(r.obs), camera: idOrNull(r.camera) };
    const current = await this.computers(userId);
    if (next.obs && !this.opts.obs.viewFor(userId).clients.some((c) => c.clientId === next.obs)) {
      return no('That is not one of your computers');
    }
    if (next.camera && next.camera !== current.camera && !allowed.includes(next.camera)) {
      return no('That computer is not in the car you are viewing');
    }
    try {
      await this.timed(this.opts.dao.setComputers(userId, next));
    } catch (err) {
      this.warn('Could not save the computer choice', err);
      return no(UNAVAILABLE);
    }
    const user = this.user(userId);
    user.computers = next;
    if (next.obs !== current.obs || next.camera !== current.camera) {
      user.history = [];
      user.seen = null;
    }
    this.opts.onChange?.(userId);
    return { ok: true, reason: null };
  }

  /** Takes a shot: both sides at once, each succeeding or failing alone, and only what happened is recorded. */
  async take(
    userId: number,
    content: ShotContent,
    context: TakeContext,
    { auto = false }: TakeOptions = {},
  ): Promise<TakeResult> {
    const user = this.user(userId);
    if (!auto) this.manual(userId);
    const computers = await this.computers(userId);
    // The camera goes first, so the new scene does not show the old picture.
    const delay = content.obs && content.camera ? await this.sceneDelay(userId) : 0;
    // What was on air before the first shot, so Back can return to it.
    this.observe(userId);
    user.busy++;
    try {
      let camera: Camera | null = null;
      const [obsSide, cameraSide] = await Promise.all([
        content.obs
          ? delay
            ? sleep(delay).then(() => this.takeScene(userId, content.obs!))
            : this.takeScene(userId, content.obs)
          : null,
        content.camera
          ? this.takeCamera(computers, content.camera, context).then(({ side, taken }) => {
              camera = taken;
              return side;
            })
          : null,
      ]);
      const head = user.history.at(-1);
      const scene = obsSide?.ok ? content.obs!.scene : null;
      if (scene !== null || camera) {
        this.push(userId, {
          scene: scene ?? head?.scene ?? this.sceneOnAir(userId),
          camera: camera ?? head?.camera ?? null,
          at: Date.now(),
        });
      }
      return { obs: obsSide, camera: cameraSide };
    } finally {
      user.busy--;
      user.seen = null;
    }
  }

  /** Takes what was on air before the current entry. Taking it again returns. */
  async back(userId: number, context: TakeContext): Promise<TakeResult> {
    const history = this.user(userId).history;
    const [previous, head] = [history.at(-2), history.at(-1)];
    if (!previous || !head) return { obs: null, camera: null };
    const moved = previous.camera && !sameCamera(previous.camera, head.camera);
    const content: ShotContent = {
      obs:
        previous.scene && previous.scene !== this.sceneOnAir(userId)
          ? { scene: previous.scene }
          : null,
      camera: moved ? { groupName: previous.camera!.groupName, car: previous.camera!.car } : null,
    };
    return this.take(userId, content, context);
  }

  /** A camera the user switched with the camera controls. */
  async noteCamera(
    userId: number,
    clientId: string,
    camera: Camera,
    allowed: readonly string[],
  ): Promise<void> {
    const computers = await this.computers(userId);
    if (clientId !== cameraClient(computers, allowed)) return;
    this.manual(userId);
    const head = this.user(userId).history.at(-1);
    this.push(userId, {
      scene: head?.scene ?? this.sceneOnAir(userId),
      camera,
      at: Date.now(),
    });
  }

  /** Looks for scenes changed in OBS itself. */
  tick(): void {
    for (const userId of this.users.keys()) this.observe(userId);
  }

  private observe(userId: number): void {
    const user = this.user(userId);
    if (user.busy > 0) return;
    const scene = this.sceneOnAir(userId);
    const head = user.history.at(-1);
    if (scene === null || scene === head?.scene) {
      user.seen = null;
    } else if (!head) {
      this.push(userId, { scene, camera: null, at: Date.now() });
    } else if (user.seen?.scene !== scene) {
      user.seen = { scene, at: Date.now() };
    } else if (Date.now() - user.seen.at >= (this.opts.holdMs ?? 2000)) {
      this.manual(userId);
      this.push(userId, { scene, camera: head.camera, at: user.seen.at });
    }
  }

  private async takeScene(userId: number, obs: NonNullable<ShotContent['obs']>): Promise<ShotSide> {
    const clientId = this.obsClient(userId);
    if (!clientId) {
      return failed(
        this.obsClients(userId).length ? 'Choose which computer runs OBS' : 'OBS is not set up',
      );
    }
    const result = await this.opts.obs.switchScene(userId, { clientId, ...obs });
    return result.outcome === 'applied'
      ? { ok: true, reason: null }
      : failed(result.reason ?? 'OBS did not switch');
  }

  private async takeCamera(
    computers: ShotComputers,
    shot: NonNullable<ShotContent['camera']>,
    { allowed, race, session }: TakeContext,
  ): Promise<{ side: ShotSide; taken: Camera | null }> {
    const no = (reason: string) => ({ side: failed(reason), taken: null });
    if (!allowed.length) return no('No camera computer in the car you are viewing');
    const clientId = cameraClient(computers, allowed);
    if (!clientId) return no('Choose which computer runs the camera');
    if (!allowed.includes(clientId)) {
      return no('Your camera computer is not in the car you are viewing');
    }
    const group = session?.camera_groups?.find((g) => g?.group_name === shot.groupName);
    if (!group) return no(`This session has no ${shot.groupName} camera`);
    const numbers = new Set(
      (session?.drivers ?? [])
        .filter((d) => !d.is_spectator && !d.is_pace_car)
        .map((d) => d.car_number),
    );
    const car = resolveShotCar(shot.car, race, numbers);
    if ('reason' in car) return no(car.reason);

    const result = await this.opts.camera.switchCamera(
      { targetClientId: clientId, ...car, group: group.group_num },
      allowed,
      session,
    );
    if (result.outcome !== 'applied') {
      return no(CAMERA_OUTCOMES[result.outcome] ?? result.reason ?? 'The camera did not switch');
    }
    return {
      side: { ok: true, reason: null },
      taken: {
        car: 'follow' in car ? { role: car.follow } : { number: car.carNumber },
        groupName: shot.groupName,
      },
    };
  }

  private obsClients(userId: number) {
    return this.opts.obs.viewFor(userId).clients.filter((c) => c.setup !== null);
  }

  /** The chosen OBS computer, else the only one. */
  private obsClient(userId: number): string | null {
    const chosen = this.user(userId).computers?.obs;
    if (chosen) return chosen;
    const clients = this.obsClients(userId);
    return clients.length === 1 ? clients[0]!.clientId : null;
  }

  private sceneOnAir(userId: number): string | null {
    const id = this.obsClient(userId);
    const state = this.opts.obs.viewFor(userId).clients.find((c) => c.clientId === id)?.state;
    return state?.status === 'connected' ? state.currentScene : null;
  }

  private async computers(userId: number): Promise<ShotComputers> {
    const user = this.user(userId);
    if (user.computers) return user.computers;
    try {
      user.computers = await this.timed(this.opts.dao.computers(userId));
      return user.computers;
    } catch (err) {
      // Not kept, so it is read again later; meanwhile the only candidates are used.
      this.warn('Could not read the computer choice', err);
      return NONE;
    }
  }

  private push(userId: number, entry: Entry): void {
    const user = this.user(userId);
    user.seen = null;
    const head = user.history.at(-1);
    if (head && sameEntry(head, entry)) return;
    user.history = [...user.history, entry].slice(-HISTORY_MAX);
    this.opts.onChange?.(userId);
  }

  /** A choice by hand: a waiting trigger shot is no longer wanted, and rules hold back for a while. */
  private manual(userId: number): void {
    this.user(userId).manualAt = Date.now();
    this.lineUp(userId, null);
    this.opts.onManual?.(userId);
  }

  private changedShots(userId: number): void {
    this.user(userId).saved = null;
    this.opts.onChange?.(userId);
  }

  private user(userId: number): User {
    let user = this.users.get(userId);
    if (!user) {
      user = {
        history: [],
        busy: 0,
        seen: null,
        computers: null,
        saved: null,
        sceneDelayMs: null,
        linedUp: null,
        manualAt: null,
      };
      this.users.set(userId, user);
    }
    return user;
  }

  /** A take must not wait on a database that hangs. */
  private timed<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('The database did not answer')),
        this.opts.dbTimeoutMs ?? 1500,
      );
      work.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  private warn(message: string, err: unknown): void {
    this.opts.logger.warn(message, { error: String(err) });
  }
}

const no = (reason: string): ShotReply => ({ ok: false, reason });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The chosen camera computer, else the only one in the viewed car. */
function cameraClient(computers: ShotComputers, allowed: readonly string[]): string | null {
  return computers.camera ?? (allowed.length === 1 ? allowed[0]! : null);
}
