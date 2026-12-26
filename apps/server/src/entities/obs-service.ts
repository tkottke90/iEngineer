import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import {
  OBS_ACK_PREFIX,
  OBS_COMMAND_PREFIX,
  OBS_MAX_DURATION_MS,
  OBS_MIN_DURATION_MS,
  OBS_PROTOCOL_VERSION,
  OBS_STATE_PREFIX,
  OBS_STATE_TTL_SECS,
  type ObsAck,
  type ObsActionResult,
  type ObsCommand,
  type ObsOutcome,
  type ObsSetup,
  type ObsState,
  type ObsStatus,
  type ObsView,
} from '@iracing-engineer/types';

/**
 * Server side of OBS control (Docs/Specs/contracts/obs.md): keeps each client's reported state, and switches a scene on
 * a client of the calling user. Nothing here needs a socket, so later triggers can call `switchScene` themselves.
 */
export interface ObsServiceOptions {
  /** The user a client is registered to (`ClientRegistry.ownerOf`). */
  ownerOf: (clientId: string) => number | null;
  /** The user's registered clients. */
  clientsOf: (userId: number) => string[];
  /** Clients with camera presence: connected, whether or not they know about OBS. */
  onlineIds: () => Iterable<string>;
  /** A user's view changed. */
  onChange?: (userId: number) => void;
  /** The Redis key prefix for the remembered setups. */
  keyPrefix: string;
  ackTimeoutMs?: number;
  sweepMs?: number;
}

interface Held {
  state: ObsState;
  /** `state` as JSON, to tell a change from a refresh. */
  raw: string;
  seenAt: number;
  ownerId: number | null;
}

/** A client's setup and whose it was: another account never sees it. */
interface Remembered {
  ownerId: number;
  setup: ObsSetup;
}

interface Pending {
  clientId: string;
  resolve: (ack: ObsAck | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

const STATUSES: ReadonlySet<string> = new Set<ObsStatus>([
  'disabled',
  'connecting',
  'unreachable',
  'auth_failed',
  'incompatible',
  'connected',
]);
const MAX_PAYLOAD = 512 * 1024;
const MAX_NAMES = 1000;
const MAX_NAME_LENGTH = 1024;

const isName = (v: unknown): v is string =>
  typeof v === 'string' && v !== '' && v.length <= MAX_NAME_LENGTH;
const isNames = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_NAMES && v.every(isName);

function parseJson(raw: string): Record<string, unknown> | null {
  if (raw.length > MAX_PAYLOAD) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A well-formed state with only the contract's fields, or null. */
export function parseState(raw: string): ObsState | null {
  const s = parseJson(raw);
  if (!s || s.v !== OBS_PROTOCOL_VERSION) return null;
  if (typeof s.status !== 'string' || !STATUSES.has(s.status)) return null;
  if (!isNames(s.scenes) || !isNames(s.transitions)) return null;
  const duration = s.transitionDurationMs;
  return {
    v: OBS_PROTOCOL_VERSION,
    status: s.status as ObsStatus,
    computerName: typeof s.computerName === 'string' ? s.computerName.slice(0, 64) : '',
    currentScene: isName(s.currentScene) ? s.currentScene : null,
    scenes: s.scenes,
    transitions: s.transitions,
    currentTransition: isName(s.currentTransition) ? s.currentTransition : null,
    transitionDurationMs: Number.isInteger(duration) ? (duration as number) : null,
  };
}

function parseRemembered(raw: string): Remembered | null {
  const r = parseJson(raw);
  const s = r?.setup as Partial<ObsSetup> | undefined;
  if (!r || !Number.isInteger(r.ownerId) || !s) return null;
  if (typeof s.computerName !== 'string' || !isNames(s.scenes) || !isNames(s.transitions)) {
    return null;
  }
  const { computerName, scenes, transitions } = s;
  return { ownerId: r.ownerId as number, setup: { computerName, scenes, transitions } };
}

export function parseObsAck(raw: string): ObsAck | null {
  const a = parseJson(raw);
  if (!a || a.v !== OBS_PROTOCOL_VERSION || typeof a.id !== 'string' || a.id === '') return null;
  if (a.status !== 'applied' && a.status !== 'rejected') return null;
  return {
    v: OBS_PROTOCOL_VERSION,
    id: a.id,
    status: a.status,
    ...(typeof a.reason === 'string' ? { reason: a.reason.slice(0, 500) } : {}),
  };
}

/** The client's own refusals carry its status, which the web app treats as its own outcome. */
function ackOutcome(ack: ObsAck): ObsOutcome {
  if (ack.status === 'applied') return 'applied';
  if (ack.reason === 'disabled') return 'disabled';
  return ack.reason && STATUSES.has(ack.reason) ? 'obs_unavailable' : 'rejected';
}

export class ObsService {
  private readonly states = new Map<string, Held>();
  private readonly setups = new Map<string, Remembered>();
  private readonly lastResults = new Map<number, ObsActionResult>();
  private readonly pending = new Map<string, Pending>();
  private online = new Set<string>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly cmd: Redis,
    private readonly sub: Redis,
    private readonly logger: NamespacedLogger,
    private readonly opts: ObsServiceOptions,
  ) {}

  async start(): Promise<void> {
    await this.loadSetups();
    this.sub.on('pmessage', (_pattern: string, channel: string, message: string) =>
      this.onMessage(channel, message),
    );
    await this.sub.psubscribe(`${OBS_STATE_PREFIX}:*`, `${OBS_ACK_PREFIX}:*`);
    this.sweepTimer = setInterval(() => this.sweep(), this.opts.sweepMs ?? 1000);
    this.sweepTimer.unref?.();
  }

  stop(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    this.pending.clear();
  }

  /** The user's clients and what each reports. Only their own: nobody else's state is ever returned. */
  viewFor(userId: number): ObsView {
    const online = new Set(this.opts.onlineIds());
    const clients = [...this.opts.clientsOf(userId)].sort().map((clientId) => {
      const state = this.states.get(clientId)?.state ?? null;
      const remembered = this.setups.get(clientId);
      const setup = remembered?.ownerId === userId ? remembered.setup : null;
      return { clientId, online: state !== null || online.has(clientId), state, setup };
    });
    return { clients, lastResult: this.lastResults.get(userId) ?? null };
  }

  /** Call when camera presence may have changed: it tells an offline client from one without OBS control. */
  presenceChanged(): void {
    const next = new Set(this.opts.onlineIds());
    const changed = [...next, ...this.online].filter((id) => next.has(id) !== this.online.has(id));
    this.online = next;
    this.notify(changed.map((id) => this.opts.ownerOf(id)));
  }

  async switchScene(userId: number, req: unknown): Promise<ObsActionResult> {
    const r = (req ?? {}) as Record<string, unknown>;
    const clientId = typeof r.clientId === 'string' ? r.clientId : '';
    const scene = typeof r.scene === 'string' ? r.scene : '';
    const owned = this.opts.ownerOf(clientId) === userId;
    const finish = (id: string | null, outcome: ObsOutcome, reason: string | null) => {
      const result: ObsActionResult = { id, clientId, scene, outcome, reason, at: Date.now() };
      if (owned) {
        this.lastResults.set(userId, result);
        this.notify([userId]);
      }
      if (outcome !== 'applied') this.logger.warn('OBS switch not applied', { ...result });
      return result;
    };

    if (!owned) return finish(null, 'invalid', 'Not one of your clients');
    const state = this.states.get(clientId)?.state;
    if (!state) return finish(null, 'not_connected', 'Your client is not connected');
    if (state.status === 'disabled') {
      return finish(null, 'disabled', 'OBS control is turned off on this client');
    }
    if (state.status !== 'connected') {
      return finish(null, 'obs_unavailable', 'The client is not connected to OBS');
    }
    if (!state.scenes.includes(scene)) return finish(null, 'invalid', 'No such scene in OBS');
    const { transition, durationMs } = r;
    if (
      transition !== undefined &&
      (typeof transition !== 'string' || !state.transitions.includes(transition))
    ) {
      return finish(null, 'invalid', 'No such transition in OBS');
    }
    if (
      durationMs !== undefined &&
      (!Number.isInteger(durationMs) ||
        (durationMs as number) < OBS_MIN_DURATION_MS ||
        (durationMs as number) > OBS_MAX_DURATION_MS)
    ) {
      return finish(
        null,
        'invalid',
        `Duration must be ${OBS_MIN_DURATION_MS} to ${OBS_MAX_DURATION_MS} ms`,
      );
    }

    const command: ObsCommand = {
      v: OBS_PROTOCOL_VERSION,
      id: randomUUID(),
      scene,
      ...(typeof transition === 'string' ? { transition } : {}),
      ...(durationMs !== undefined ? { durationMs: durationMs as number } : {}),
    };
    const ackPromise = new Promise<ObsAck | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(command.id);
        resolve(null);
      }, this.opts.ackTimeoutMs ?? 5000);
      this.pending.set(command.id, { clientId, resolve, timer });
    });

    let receivers: number;
    try {
      receivers = await this.cmd.publish(
        `${OBS_COMMAND_PREFIX}:${clientId}`,
        JSON.stringify(command),
      );
    } catch (err) {
      this.settle(command.id, null);
      return finish(command.id, 'not_delivered', `Publish failed: ${String(err)}`);
    }
    if (receivers === 0) {
      this.settle(command.id, null);
      return finish(command.id, 'not_delivered', 'Your client is not listening');
    }

    const ack = await ackPromise;
    if (!ack) return finish(command.id, 'timeout', 'No answer from your client');
    return finish(command.id, ackOutcome(ack), ack.reason ?? null);
  }

  /** Drops the state of a client that has gone quiet. */
  sweep(now = Date.now()): void {
    const owners: (number | null)[] = [];
    for (const [clientId, held] of this.states) {
      if (now - held.seenAt < OBS_STATE_TTL_SECS * 1000) continue;
      this.states.delete(clientId);
      owners.push(held.ownerId, this.opts.ownerOf(clientId));
    }
    this.notify(owners);
  }

  /** The client id comes from the channel, which Redis's rules tie to the publisher; never from the payload. */
  private onMessage(channel: string, message: string): void {
    if (channel.startsWith(`${OBS_STATE_PREFIX}:`)) {
      this.onState(channel.slice(OBS_STATE_PREFIX.length + 1), message);
    } else if (channel.startsWith(`${OBS_ACK_PREFIX}:`)) {
      const ack = parseObsAck(message);
      if (ack && this.pending.get(ack.id)?.clientId === channel.slice(OBS_ACK_PREFIX.length + 1)) {
        this.settle(ack.id, ack);
      }
    }
  }

  private onState(clientId: string, message: string): void {
    const state = parseState(message);
    if (!state) return;
    const raw = JSON.stringify(state);
    const ownerId = this.opts.ownerOf(clientId);
    const held = this.states.get(clientId);
    this.states.set(clientId, { state, raw, ownerId, seenAt: Date.now() });
    this.remember(clientId, ownerId, state);
    if (held?.raw !== raw || held.ownerId !== ownerId) {
      // A client that moved to another account changes both accounts' views.
      this.notify([ownerId, held?.ownerId ?? null]);
    }
  }

  private get setupsKey(): string {
    return `${this.opts.keyPrefix}:obs-setups`;
  }

  private async loadSetups(): Promise<void> {
    try {
      for (const [clientId, raw] of Object.entries(await this.cmd.hgetall(this.setupsKey))) {
        const remembered = parseRemembered(raw);
        if (remembered) this.setups.set(clientId, remembered);
      }
    } catch (err) {
      this.logger.warn('Could not load the remembered OBS setups', { error: String(err) });
    }
  }

  private remember(clientId: string, ownerId: number | null, state: ObsState): void {
    const held = this.setups.get(clientId);
    const failed = (err: unknown) =>
      this.logger.warn('Could not save an OBS setup', { error: String(err) });

    if (state.status === 'disabled' || ownerId === null) {
      if (this.setups.delete(clientId)) this.cmd.hdel(this.setupsKey, clientId).catch(failed);
      return;
    }

    // Only a connected client knows the lists; the others keep the last ones.
    const known = held?.ownerId === ownerId ? held.setup : null;
    const source = state.status === 'connected' ? state : known;
    const next: Remembered = {
      ownerId,
      setup: {
        computerName: state.computerName,
        scenes: source?.scenes ?? [],
        transitions: source?.transitions ?? [],
      },
    };
    const raw = JSON.stringify(next);
    if (held && JSON.stringify(held) === raw) return;
    this.setups.set(clientId, next);
    this.cmd.hset(this.setupsKey, clientId, raw).catch(failed);
  }

  private notify(owners: (number | null)[]): void {
    for (const id of new Set(owners)) if (id !== null) this.opts.onChange?.(id);
  }

  private settle(id: string, ack: ObsAck | null): void {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    p.resolve(ack);
  }
}
