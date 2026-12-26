import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import {
  CAMERA_ACK_CHANNEL,
  CAMERA_COMMAND_CHANNEL,
  CAMERA_PROTOCOL_VERSION,
  CLIENT_PRESENCE_PREFIX,
  FOLLOW_TARGETS,
  REASON_DISABLED,
  REASON_DRIVING,
  type CameraAck,
  type CameraActionResult,
  type CameraCommand,
  type CameraOutcome,
  type FollowTarget,
  type ClientPresence,
  type SessionEvent,
  type UiSetResult,
} from '@iracing-engineer/types';

/**
 * Server side of camera control (Docs/Specs/contracts/camera.md): validates a
 * browser request, picks the target client from presence, publishes
 * `camera:command` addressed to it, and waits for that client's `camera:ack`.
 * Every request resolves to exactly one outcome — success is never assumed.
 */
export interface CameraServiceOptions {
  ackTimeoutMs?: number;
  presencePollMs?: number;
  onChange?: () => void;
  /** The clients each poll found, with the poll's time (ms): `ClientLastSeen` records them. */
  onSeen?: (clientIds: string[], at: number) => void;
}

interface Pending {
  /** Only an ack from this client settles the command. */
  targetClientId: string;
  resolve: (ack: CameraAck | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type ValidatedRequest = {
  carNumber: string;
  follow?: FollowTarget;
  group: number;
  camera: number;
};

/** Shape/range validation, plus session checks when session info is known. */
export function validateRequest(
  req: unknown,
  session: SessionEvent | null,
): { ok: true; value: ValidatedRequest } | { ok: false; reason: string } {
  const r = (req ?? {}) as Record<string, unknown>;
  const carNumber = typeof r.carNumber === 'string' ? r.carNumber : String(r.carNumber ?? '');
  const group = Number(r.group);
  const camera = r.camera === undefined ? 0 : Number(r.camera);
  const follow = FOLLOW_TARGETS.find((t) => t === r.follow);
  if (r.follow !== undefined && !follow) return { ok: false, reason: 'unknown follow target' };
  if (!follow && !/^\d{1,3}$/.test(carNumber))
    return { ok: false, reason: 'carNumber must be 1–3 digits' };
  if (!Number.isInteger(group) || group < 1 || group > 65535)
    return { ok: false, reason: 'group out of range' };
  if (!Number.isInteger(camera) || camera < 0 || camera > 65535)
    return { ok: false, reason: 'camera out of range' };
  // The session event's guard checks only its v0 fields, so these lists are not known to be arrays.
  if (
    !follow &&
    Array.isArray(session?.drivers) &&
    !session.drivers.some((d) => d?.car_number === carNumber)
  ) {
    return { ok: false, reason: `car #${carNumber} is not in this session` };
  }
  if (
    Array.isArray(session?.camera_groups) &&
    !session.camera_groups.some((g) => g?.group_num === group)
  ) {
    return { ok: false, reason: `camera group ${group} is not in this session` };
  }
  return {
    ok: true,
    value: follow ? { carNumber: '', follow, group, camera } : { carNumber, group, camera },
  };
}

export function parsePresence(raw: string | null): ClientPresence | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as ClientPresence;
    return p && p.v === CAMERA_PROTOCOL_VERSION && typeof p.clientId === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** Every key under the presence prefix, found with SCAN (never KEYS). */
async function presenceKeys(cmd: Redis): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [next, batch] = await cmd.scan(
      cursor,
      'MATCH',
      `${CLIENT_PRESENCE_PREFIX}:*`,
      'COUNT',
      100,
    );
    cursor = next;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}

const ACK_STATUSES: ReadonlySet<string> = new Set(['applied', 'rejected', 'unsupported', 'error']);

/** A well-formed ack with an id and one of the contract's statuses, or null. */
export function parseAck(raw: string): CameraAck | null {
  try {
    const ack = JSON.parse(raw) as Partial<CameraAck> | null;
    if (!ack || typeof ack !== 'object' || ack.v !== CAMERA_PROTOCOL_VERSION) return null;
    if (typeof ack.id !== 'string' || ack.id === '' || typeof ack.clientId !== 'string')
      return null;
    return typeof ack.status === 'string' && ACK_STATUSES.has(ack.status)
      ? (ack as CameraAck)
      : null;
  } catch {
    return null;
  }
}

/** The client's own refusals carry a reason the dashboard treats as its own outcome. */
function ackOutcome(ack: CameraAck): CameraOutcome {
  if (ack.status === 'rejected' && ack.reason === REASON_DISABLED) return 'disabled';
  if (ack.status === 'rejected' && ack.reason === REASON_DRIVING) return 'driving';
  return ack.status;
}

export class CameraService {
  private presences = new Map<string, ClientPresence>();
  /** Each client's newest command, so a view shows only its own car's (Docs/Specs/live-views.md §3). */
  private lastCommands = new Map<string, CameraActionResult>();
  private pending = new Map<string, Pending>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly opts: Required<Omit<CameraServiceOptions, 'onChange' | 'onSeen'>> &
    Pick<CameraServiceOptions, 'onChange' | 'onSeen'>;

  constructor(
    private readonly cmd: Redis,
    private readonly sub: Redis,
    private readonly logger: NamespacedLogger,
    opts: CameraServiceOptions = {},
  ) {
    // Defaults go last: an option passed as undefined must not override them.
    this.opts = {
      ...opts,
      ackTimeoutMs: opts.ackTimeoutMs ?? 2000,
      presencePollMs: opts.presencePollMs ?? 1000,
    };
  }

  async start(): Promise<void> {
    this.sub.on('message', (channel: string, message: string) => {
      if (channel === CAMERA_ACK_CHANNEL) this.onAck(message);
    });
    await this.sub.subscribe(CAMERA_ACK_CHANNEL);
    await this.refreshPresence().catch(() => null);
    this.pollTimer = setInterval(
      () => void this.refreshPresence().catch(() => null),
      this.opts.presencePollMs,
    );
    this.pollTimer.unref?.();
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    this.pending.clear();
  }

  /** Connected clients, sorted by id. */
  getPresences(): ClientPresence[] {
    return [...this.presences.values()].sort((a, b) => a.clientId.localeCompare(b.clientId));
  }

  /** The newest command sent to any of these clients. */
  lastCommandOf(clientIds: readonly string[]): CameraActionResult | null {
    let newest: CameraActionResult | null = null;
    for (const id of clientIds) {
      const last = this.lastCommands.get(id);
      if (last && (!newest || last.at >= newest.at)) newest = last;
    }
    return newest;
  }

  async refreshPresence(): Promise<ClientPresence[]> {
    const keys = await presenceKeys(this.cmd);
    const raws = keys.length ? await this.cmd.mget(...keys) : [];
    const next = new Map<string, ClientPresence>();
    for (const raw of raws) {
      const p = parsePresence(raw);
      if (p) next.set(p.clientId, p);
    }
    const fingerprint = (m: Map<string, ClientPresence>) =>
      JSON.stringify(
        [...m.values()]
          .map((p) => ({ ...p, ts: 0 }))
          .sort((a, b) => a.clientId.localeCompare(b.clientId)),
      );
    const changed = fingerprint(next) !== fingerprint(this.presences);
    this.presences = next;
    if (next.size > 0) {
      try {
        this.opts.onSeen?.([...next.keys()], Date.now());
      } catch (err) {
        // Recording a sighting must never stop the poll.
        this.logger.warn('Recording seen clients failed', { error: String(err) });
      }
    }
    if (changed) this.opts.onChange?.();
    return this.getPresences();
  }

  /**
   * Sends a camera command to one of the `allowed` clients: the clients in the caller's car (Docs/Specs/live-views.md
   * §3), validated against the caller's session (Docs/Specs/concurrent-sessions.md §3). A target outside them is
   * refused, and a target may be left out while exactly one of them is connected.
   */
  async switchCamera(
    req: unknown,
    allowed: readonly string[],
    /** The caller's session: its drivers and camera groups validate the request. */
    sessionInfo: SessionEvent | null,
  ): Promise<CameraActionResult> {
    const asked = (req as Record<string, unknown> | null)?.targetClientId;
    const askedTarget = typeof asked === 'string' && asked !== '' ? asked : null;
    const base = {
      targetClientId: askedTarget,
      carNumber: String((req as Record<string, unknown> | null)?.carNumber ?? ''),
      group: Number((req as Record<string, unknown> | null)?.group ?? 0),
      camera: Number((req as Record<string, unknown> | null)?.camera ?? 0),
    };
    const finish = (
      id: string | null,
      outcome: CameraOutcome,
      reason: string | null,
      v: Omit<CameraActionResult, 'id' | 'outcome' | 'reason' | 'at'> = base,
    ) => {
      const result: CameraActionResult = { id, outcome, reason, ...v, at: Date.now() };
      // Kept per client: a request that never reached a client of the caller's car shows on no panel.
      if (v.targetClientId && allowed.includes(v.targetClientId)) {
        this.lastCommands.set(v.targetClientId, result);
        this.opts.onChange?.();
      }
      if (outcome !== 'applied') this.logger.warn('Camera command not applied', { ...result });
      return result;
    };

    if (askedTarget && !allowed.includes(askedTarget)) {
      return finish(null, 'invalid', 'Not a client in your car');
    }
    const valid = validateRequest(req, sessionInfo);
    if (!valid.ok) return finish(null, 'invalid', valid.reason);
    let v: Omit<CameraActionResult, 'id' | 'outcome' | 'reason' | 'at'> = {
      ...valid.value,
      targetClientId: askedTarget,
    };

    let presences: ClientPresence[];
    try {
      presences = (await this.refreshPresence()).filter((p) => allowed.includes(p.clientId));
    } catch (err) {
      return finish(null, 'not_connected', `Redis unavailable: ${String(err)}`, v);
    }
    if (presences.length === 0) {
      return finish(null, 'not_connected', 'No racing client in your car is connected', v);
    }
    // A single connected client in the car needs no choosing; with several, the caller must pick.
    if (!askedTarget && presences.length > 1) {
      return finish(
        null,
        'invalid',
        'targetClientId is required when several clients are connected',
        v,
      );
    }
    const presence = askedTarget ? presences.find((p) => p.clientId === askedTarget) : presences[0];
    if (!presence) {
      return finish(null, 'not_connected', `Client ${askedTarget} is not connected`, v);
    }
    v = { ...v, targetClientId: presence.clientId };
    if (!presence.cameraSupported) {
      return finish(
        null,
        'unsupported',
        `Camera control is not supported on ${presence.platform}`,
        v,
      );
    }
    if (!presence.cameraEnabled) {
      return finish(null, 'disabled', 'Camera control is turned off on this client', v);
    }

    if (v.follow && !presence.followSupported) {
      return finish(null, 'unsupported', 'Update the desktop client to follow that target', v);
    }

    const command: CameraCommand = {
      v: CAMERA_PROTOCOL_VERSION,
      id: randomUUID(),
      targetClientId: presence.clientId,
      issuedAt: Date.now(),
      ...(v.follow
        ? { action: 'follow' as const, follow: v.follow }
        : { action: 'switch_num' as const, carNumber: v.carNumber }),
      group: v.group,
      camera: v.camera,
    };
    this.lastCommands.set(presence.clientId, {
      id: command.id,
      outcome: 'timeout',
      reason: 'pending',
      ...v,
      at: Date.now(),
    });
    const sent = await this.send(command);
    return finish(command.id, sent.outcome, sent.reason, v);
  }

  /**
   * Shows or hides iRacing's interface on one of the `allowed` clients. It is not a camera command a panel reports, so it
   * leaves `lastCommand` alone.
   */
  async setUi(req: unknown, allowed: readonly string[]): Promise<UiSetResult> {
    const { targetClientId, visible } = (req ?? {}) as Record<string, unknown>;
    if (typeof targetClientId !== 'string' || typeof visible !== 'boolean') {
      return { outcome: 'invalid', reason: 'targetClientId and visible are required' };
    }
    if (!allowed.includes(targetClientId)) {
      return { outcome: 'invalid', reason: 'Not a client in your car' };
    }
    let presence: ClientPresence | undefined;
    try {
      presence = (await this.refreshPresence()).find((p) => p.clientId === targetClientId);
    } catch (err) {
      return { outcome: 'not_connected', reason: `Redis unavailable: ${String(err)}` };
    }
    if (!presence) return { outcome: 'not_connected', reason: 'The client is not connected' };
    if (!presence.cameraSupported) return { outcome: 'unsupported', reason: null };
    if (!presence.cameraEnabled) return { outcome: 'disabled', reason: null };
    // An older client reports no state and would refuse the action as malformed.
    if (presence.uiVisible === undefined) {
      return { outcome: 'rejected', reason: 'The client does not report iRacing’s interface' };
    }
    const sent = await this.send({
      v: CAMERA_PROTOCOL_VERSION,
      id: randomUUID(),
      targetClientId,
      issuedAt: Date.now(),
      action: visible ? 'show_ui' : 'hide_ui',
    });
    if (sent.outcome !== 'applied') this.logger.warn('iRacing UI command not applied', sent);
    return sent;
  }

  /** Publishes one command and waits for its target's ack. */
  private async send(command: CameraCommand): Promise<UiSetResult> {
    const ackPromise = new Promise<CameraAck | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(command.id);
        resolve(null);
      }, this.opts.ackTimeoutMs);
      this.pending.set(command.id, { targetClientId: command.targetClientId, resolve, timer });
    });

    let receivers: number;
    try {
      receivers = await this.cmd.publish(CAMERA_COMMAND_CHANNEL, JSON.stringify(command));
    } catch (err) {
      this.settle(command.id, null);
      return { outcome: 'not_delivered', reason: `Publish failed: ${String(err)}` };
    }
    if (receivers === 0) {
      this.settle(command.id, null);
      return { outcome: 'not_delivered', reason: 'No client is subscribed to camera:command' };
    }

    const ack = await ackPromise;
    if (!ack) {
      return {
        outcome: 'timeout',
        reason: `No acknowledgement within ${this.opts.ackTimeoutMs} ms`,
      };
    }
    return { outcome: ackOutcome(ack), reason: ack.reason ?? null };
  }

  private onAck(message: string): void {
    // Anything that can write to Redis can publish here; a bad ack is ignored and the command times out.
    const ack = parseAck(message);
    if (!ack) return;
    // Another client answering someone else's command is not an answer.
    if (this.pending.get(ack.id)?.targetClientId !== ack.clientId) return;
    this.settle(ack.id, ack);
  }

  private settle(id: string, ack: CameraAck | null): void {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    p.resolve(ack);
  }
}
