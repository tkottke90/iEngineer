import {
  parseShotContent,
  parseTriggerRule,
  TRIGGER_RULES_MAX,
  type SavedShot,
  type ShotReply,
  type TakeResult,
  type TriggerFiring,
  type TriggerRule,
  type TriggerRuleInput,
  type TriggersView,
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { TriggersDao } from '../dao/triggers.dao.js';
import type { Viewer } from './session-access.js';
import type { ShotService, TakeContext } from './shot-service.js';
import { conditionKey, hasNoData, TriggerDetector, type Observation } from './trigger-detector.js';

/** The car the camera computer is in, as far as the user may see it. */
export interface Followed {
  /** The session, the same from practice to race (`<sub_session_id>`). */
  base: string;
  carIdx: number;
  /** The camera computer's driver is in the car, so iRacing keeps the view on it. */
  inCar: boolean;
  observation: Observation;
  context: TakeContext;
}

export interface TriggerServiceOptions {
  dao: Pick<TriggersDao, 'listByUser' | 'add' | 'update' | 'setEnabled' | 'setPosition' | 'delete'>;
  shots: Pick<
    ShotService,
    'saved' | 'take' | 'lineUp' | 'computersOf' | 'manualAt' | 'sceneDelay' | 'setSceneDelay'
  >;
  /** `chosen` is the camera computer picked for shots, or null. */
  follow: (user: Viewer, chosen: string | null) => Promise<Followed | null>;
  logger: Pick<NamespacedLogger, 'warn' | 'debug'>;
  onChange?: (userId: number) => void;
  tickMs?: number;
  dbTimeoutMs?: number;
}

/** How long after a choice by hand a rule only lines its shot up. */
export const MANUAL_HOLD_MS = 10_000;
const UNAVAILABLE = 'The database is unavailable';

interface Armed {
  viewer: Viewer;
  base: string | null;
  car: string | null;
  detector: TriggerDetector;
  /** A tow or repair camera move kept until the driver is out of the car. */
  waiting: {
    content: NonNullable<Parameters<ShotService['take']>[1]['camera']>;
    since: number;
    seenOnPit: boolean;
  } | null;
  /** The ids of rules without data at the last look, to push when they change. */
  noData: string;
  busy: boolean;
}

interface User {
  rules: (TriggerRuleInput & { id: number; position: number })[] | null;
  armed: Armed | null;
  last: TriggerFiring | null;
}

/**
 * Each user's trigger rules and master switch, and what fires (Docs/Specs/broadcast-triggers.md). Rules run from memory,
 * so the database is not on the live path; the master switch is held only here.
 */
export class TriggerService {
  private readonly users = new Map<number, User>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly opts: TriggerServiceOptions) {}

  start(): void {
    this.timer = setInterval(() => void this.tick(), this.opts.tickMs ?? 250);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.users.clear();
  }

  async view(viewer: Viewer): Promise<TriggersView> {
    const user = this.user(viewer.id);
    const [rules, saved, sceneDelayMs] = await Promise.all([
      this.rules(viewer.id),
      this.opts.shots.saved(viewer.id),
      this.opts.shots.sceneDelay(viewer.id),
    ]);
    const followed = await this.follow(viewer).catch(() => null);
    return {
      armed: user.armed !== null,
      rules: (rules ?? []).map(
        ({ id, name, condition, shotId, mode, enabled }): TriggerRule => ({
          id,
          name,
          condition,
          shotId,
          mode,
          enabled,
          problem:
            saved && !saved.some((s) => s.id === shotId)
              ? 'shot_deleted'
              : hasNoData(condition, followed?.observation ?? null)
                ? 'no_data'
                : null,
        }),
      ),
      last: user.last,
      sceneDelayMs,
      error: rules && saved ? null : UNAVAILABLE,
    };
  }

  async arm(viewer: Viewer, armed: unknown): Promise<ShotReply> {
    const user = this.user(viewer.id);
    if (armed !== true) {
      this.disarm(viewer.id);
      return ok;
    }
    if (user.armed) return ok;
    if (!(await this.rules(viewer.id)) || !(await this.opts.shots.saved(viewer.id))) {
      return no(UNAVAILABLE);
    }
    user.armed = {
      viewer,
      base: null,
      car: null,
      detector: new TriggerDetector(),
      waiting: null,
      noData: '',
      busy: false,
    };
    // What is true now is the starting point, so switching on fires nothing.
    await this.look(viewer.id, user);
    this.opts.onChange?.(viewer.id);
    return ok;
  }

  async save(userId: number, request: unknown): Promise<ShotReply> {
    const r = (request ?? {}) as Record<string, unknown>;
    const id = Number.isInteger(r.id) ? (r.id as number) : null;
    const rule = parseTriggerRule(r.rule);
    if (typeof rule === 'string') return no(rule);
    const [rules, saved] = [await this.rules(userId), await this.opts.shots.saved(userId)];
    if (!rules || !saved) return no(UNAVAILABLE);
    if (!saved.some((s) => s.id === rule.shotId)) return no('That shot no longer exists');
    if (id === null && rules.length >= TRIGGER_RULES_MAX) {
      return no(`You can have ${TRIGGER_RULES_MAX} rules. Delete one first.`);
    }
    return this.write(userId, async () => {
      if (id === null) {
        const position = Math.max(-1, ...rules.map((x) => x.position)) + 1;
        await this.opts.dao.add(userId, position, rule);
        return true;
      }
      return this.opts.dao.update(userId, id, rule);
    });
  }

  async enable(userId: number, id: unknown, enabled: unknown): Promise<ShotReply> {
    if (!Number.isInteger(id) || typeof enabled !== 'boolean') return no(GONE);
    return this.write(userId, () => this.opts.dao.setEnabled(userId, id as number, enabled));
  }

  async delete(userId: number, id: unknown): Promise<ShotReply> {
    if (!Number.isInteger(id)) return no(GONE);
    return this.write(userId, () => this.opts.dao.delete(userId, id as number));
  }

  /** Moves a rule one place up or down. */
  async move(userId: number, id: unknown, up: unknown): Promise<ShotReply> {
    const rules = await this.rules(userId);
    if (!rules) return no(UNAVAILABLE);
    const order = rules.map((x) => x.id);
    const at = order.indexOf(id as number);
    if (at < 0) return no(GONE);
    const to = at + (up === true ? -1 : 1);
    if (to < 0 || to >= order.length) return ok;
    [order[at], order[to]] = [order[to]!, order[at]!];
    return this.write(userId, async () => {
      for (const [position, ruleId] of order.entries()) {
        await this.opts.dao.setPosition(userId, ruleId, position);
      }
      return true;
    });
  }

  async setDelay(userId: number, ms: unknown): Promise<ShotReply> {
    const reply = await this.opts.shots.setSceneDelay(userId, ms);
    if (reply.ok) this.opts.onChange?.(userId);
    return reply;
  }

  /** The user's saved shots changed, so a rule may have lost or regained its shot. */
  shotsChanged(userId: number): void {
    if (this.users.has(userId)) this.opts.onChange?.(userId);
  }

  /** The user chose something on air by hand: a waiting camera move is no longer wanted. */
  manual(userId: number): void {
    const armed = this.users.get(userId)?.armed;
    if (armed) armed.waiting = null;
  }

  async tick(): Promise<void> {
    await Promise.all(
      [...this.users].map(async ([userId, user]) => {
        const armed = user.armed;
        if (!armed || armed.busy) return;
        armed.busy = true;
        try {
          await this.look(userId, user);
        } catch (err) {
          this.opts.logger.warn('Checking triggers failed', { userId, error: String(err) });
        } finally {
          armed.busy = false;
        }
      }),
    );
  }

  private disarm(userId: number): void {
    const user = this.user(userId);
    if (!user.armed) return;
    user.armed = null;
    this.opts.shots.lineUp(userId, null);
    this.opts.onChange?.(userId);
  }

  private async follow(viewer: Viewer): Promise<Followed | null> {
    const { camera } = await this.opts.shots.computersOf(viewer.id);
    return this.opts.follow(viewer, camera);
  }

  private async look(userId: number, user: User): Promise<void> {
    const armed = user.armed!;
    const rules = await this.rules(userId);
    const followed = await this.follow(armed.viewer);
    if (user.armed !== armed || !rules) return;

    if (followed) {
      armed.base ??= followed.base;
      if (followed.base !== armed.base) return this.disarm(userId);
      const car = `${followed.base}|${followed.carIdx}`;
      if (armed.car !== null && armed.car !== car) {
        armed.detector = new TriggerDetector();
        armed.waiting = null;
      }
      armed.car = car;
    }

    const now = Date.now();
    const observation = followed?.observation ?? null;
    const fired = new Set(
      armed.detector.update(
        rules.map((r) => r.condition),
        observation,
        now,
      ),
    );
    const noData = rules
      .filter((r) => hasNoData(r.condition, observation))
      .map((r) => r.id)
      .join();
    if (noData !== armed.noData) {
      armed.noData = noData;
      this.opts.onChange?.(userId);
    }
    if (!followed) return;

    if (armed.waiting) this.wait(userId, armed, followed);

    if (!fired.size) return;
    const saved = await this.opts.shots.saved(userId);
    if (!saved || user.armed !== armed) return;
    // The highest rule that can run acts; the others that fired with it are skipped.
    for (const rule of rules) {
      if (!rule.enabled || !fired.has(conditionKey(rule.condition))) continue;
      const shot = saved.find((s) => s.id === rule.shotId);
      if (!shot) continue;
      void this.run(userId, user, armed, rule, shot, followed, now).catch((err: unknown) =>
        this.opts.logger.warn('Running a trigger failed', { userId, error: String(err) }),
      );
      return;
    }
  }

  private async run(
    userId: number,
    user: User,
    armed: Armed,
    rule: TriggerRuleInput,
    shot: SavedShot,
    followed: Followed,
    now: number,
  ): Promise<void> {
    const content = parseShotContent(shot.content);
    if (!content) return;
    const record = (outcome: TriggerFiring['outcome'], detail: string | null) => {
      user.last = { ruleName: rule.name, shotName: shot.name, at: now, outcome, detail };
      this.opts.onChange?.(userId);
    };

    const manualAt = this.opts.shots.manualAt(userId);
    if (rule.mode === 'line_up' || (manualAt !== null && now - manualAt < MANUAL_HOLD_MS)) {
      this.opts.shots.lineUp(userId, { ruleName: rule.name, content, at: now });
      return record(
        'lined_up',
        rule.mode === 'line_up' ? null : 'You had just chosen something yourself',
      );
    }

    armed.waiting = null;
    this.opts.shots.lineUp(userId, null);
    const skipCamera = followed.inCar && content.camera !== null;
    if (skipCamera && (rule.condition.type === 'tow' || rule.condition.type === 'repairs')) {
      armed.waiting = { content: content.camera!, since: now, seenOnPit: false };
    }
    const left = skipCamera ? 'Camera left: the driver is in the car' : null;
    if (skipCamera && !content.obs) return record('switched', left);

    const result = await this.opts.shots.take(
      userId,
      skipCamera ? { obs: content.obs, camera: null } : content,
      followed.context,
      { auto: true },
    );
    const reason = failureOf(result);
    record(reason ? 'failed' : 'switched', reason ?? left);
  }

  private wait(userId: number, armed: Armed, followed: Followed): void {
    const waiting = armed.waiting!;
    const car = followed.observation.car;
    if (car?.onPitRoad) waiting.seenOnPit = true;
    else if (waiting.seenOnPit) {
      armed.waiting = null;
      return;
    }
    if (followed.inCar || !car?.onPitRoad) return;
    armed.waiting = null;
    void this.opts.shots
      .take(userId, { obs: null, camera: waiting.content }, followed.context, { auto: true })
      .catch((err: unknown) =>
        this.opts.logger.warn('The waiting camera move failed', { userId, error: String(err) }),
      );
  }

  private async write(userId: number, change: () => Promise<boolean>): Promise<ShotReply> {
    const user = this.user(userId);
    try {
      if (!(await this.timed(change()))) return no(GONE);
      user.rules = await this.read(userId);
    } catch (err) {
      this.opts.logger.warn('Changing a trigger rule failed', { userId, error: String(err) });
      return no(UNAVAILABLE);
    }
    this.opts.onChange?.(userId);
    return ok;
  }

  private async rules(userId: number): Promise<User['rules']> {
    const user = this.user(userId);
    if (user.rules) return user.rules;
    try {
      user.rules = await this.read(userId);
    } catch (err) {
      this.opts.logger.warn('Could not read trigger rules', { userId, error: String(err) });
    }
    return user.rules;
  }

  private async read(userId: number): Promise<NonNullable<User['rules']>> {
    const rows = await this.timed(this.opts.dao.listByUser(userId));
    return rows.flatMap((row) => {
      const rule = parseTriggerRule(row);
      return typeof rule === 'string' ? [] : [{ ...rule, id: row.id, position: row.position }];
    });
  }

  private timed<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('The database did not answer in time')),
        this.opts.dbTimeoutMs ?? 3_000,
      );
      timer.unref?.();
      work.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  private user(userId: number): User {
    let user = this.users.get(userId);
    if (!user) {
      user = { rules: null, armed: null, last: null };
      this.users.set(userId, user);
    }
    return user;
  }
}

const GONE = 'That rule no longer exists';
const ok: ShotReply = { ok: true, reason: null };
const no = (reason: string): ShotReply => ({ ok: false, reason });
const failureOf = ({ obs, camera }: TakeResult): string | null =>
  [obs, camera].find((side) => side && !side.ok)?.reason ?? null;
