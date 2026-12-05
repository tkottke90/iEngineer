import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import {
  CAMERA_ACK_CHANNEL,
  CAMERA_COMMAND_CHANNEL,
  CAMERA_PROTOCOL_VERSION,
  CLIENT_PRESENCE_KEY,
  type CameraAck,
  type CameraActionResult,
  type CameraCommand,
  type CameraOutcome,
  type ClientPresence,
  type SessionEvent,
} from '@iracing-engineer/types';
import { logger } from '../logger.js';

/**
 * Hub side of camera control (Docs/Specs/contracts/camera.md): validates a
 * browser request, checks client presence, publishes `camera:command`, and
 * waits for the matching `camera:ack`. Every request resolves to exactly one
 * outcome — success is never assumed.
 */
export interface CameraServiceOptions {
  ackTimeoutMs?: number;
  presencePollMs?: number;
  /** Session info for car/group validation (latest session event). */
  sessionInfo?: () => SessionEvent | null;
  onChange?: () => void;
}

interface Pending {
  resolve: (ack: CameraAck | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type ValidatedRequest = { carNumber: string; group: number; camera: number };

/** Shape/range validation, plus session checks when session info is known. */
export function validateRequest(
  req: unknown,
  session: SessionEvent | null,
): { ok: true; value: ValidatedRequest } | { ok: false; reason: string } {
  const r = (req ?? {}) as Record<string, unknown>;
  const carNumber = typeof r.carNumber === 'string' ? r.carNumber : String(r.carNumber ?? '');
  const group = Number(r.group);
  const camera = r.camera === undefined ? 0 : Number(r.camera);
  if (!/^\d{1,3}$/.test(carNumber)) return { ok: false, reason: 'carNumber must be 1–3 digits' };
  if (!Number.isInteger(group) || group < 1 || group > 65535)
    return { ok: false, reason: 'group out of range' };
  if (!Number.isInteger(camera) || camera < 0 || camera > 65535)
    return { ok: false, reason: 'camera out of range' };
  if (session?.drivers && !session.drivers.some((d) => d.car_number === carNumber)) {
    return { ok: false, reason: `car #${carNumber} is not in this session` };
  }
  if (session?.camera_groups && !session.camera_groups.some((g) => g.group_num === group)) {
    return { ok: false, reason: `camera group ${group} is not in this session` };
  }
  return { ok: true, value: { carNumber, group, camera } };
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

export class CameraService {
  private presence: ClientPresence | null = null;
  private lastCommand: CameraActionResult | null = null;
  private pending = new Map<string, Pending>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly opts: Required<Omit<CameraServiceOptions, 'sessionInfo' | 'onChange'>> &
    Pick<CameraServiceOptions, 'sessionInfo' | 'onChange'>;

  constructor(
    private readonly cmd: Redis,
    private readonly sub: Redis,
    opts: CameraServiceOptions = {},
  ) {
    this.opts = {
      ackTimeoutMs: opts.ackTimeoutMs ?? 2000,
      presencePollMs: opts.presencePollMs ?? 1000,
      ...opts,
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

  getPresence(): ClientPresence | null {
    return this.presence;
  }

  getLastCommand(): CameraActionResult | null {
    return this.lastCommand;
  }

  async refreshPresence(): Promise<ClientPresence | null> {
    const next = parsePresence(await this.cmd.get(CLIENT_PRESENCE_KEY));
    const changed =
      JSON.stringify(next && { ...next, ts: 0 }) !==
      JSON.stringify(this.presence && { ...this.presence, ts: 0 });
    this.presence = next;
    if (changed) this.opts.onChange?.();
    return next;
  }

  async switchCamera(req: unknown): Promise<CameraActionResult> {
    const base = {
      carNumber: String((req as Record<string, unknown> | null)?.carNumber ?? ''),
      group: Number((req as Record<string, unknown> | null)?.group ?? 0),
      camera: Number((req as Record<string, unknown> | null)?.camera ?? 0),
    };
    const finish = (id: string | null, outcome: CameraOutcome, reason: string | null, v = base) => {
      const result: CameraActionResult = { id, outcome, reason, ...v, at: Date.now() };
      this.lastCommand = result;
      this.opts.onChange?.();
      if (outcome !== 'applied') logger.warn('[camera] Command not applied', { ...result });
      return result;
    };

    const valid = validateRequest(req, this.opts.sessionInfo?.() ?? null);
    if (!valid.ok) return finish(null, 'invalid', valid.reason);
    const v = valid.value;

    let presence: ClientPresence | null;
    try {
      presence = await this.refreshPresence();
    } catch (err) {
      return finish(null, 'not_connected', `Redis unavailable: ${String(err)}`, v);
    }
    if (!presence) return finish(null, 'not_connected', 'No racing client is connected', v);
    if (!presence.cameraSupported) {
      return finish(
        null,
        'unsupported',
        `Camera control is not supported on ${presence.platform}`,
        v,
      );
    }

    const command: CameraCommand = {
      v: CAMERA_PROTOCOL_VERSION,
      id: randomUUID(),
      issuedAt: Date.now(),
      action: 'switch_num',
      carNumber: v.carNumber,
      group: v.group,
      camera: v.camera,
    };
    const ackPromise = new Promise<CameraAck | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(command.id);
        resolve(null);
      }, this.opts.ackTimeoutMs);
      this.pending.set(command.id, { resolve, timer });
    });
    this.lastCommand = {
      id: command.id,
      outcome: 'timeout',
      reason: 'pending',
      ...v,
      at: Date.now(),
    };

    let receivers: number;
    try {
      receivers = await this.cmd.publish(CAMERA_COMMAND_CHANNEL, JSON.stringify(command));
    } catch (err) {
      this.settle(command.id, null);
      return finish(command.id, 'not_delivered', `Publish failed: ${String(err)}`, v);
    }
    if (receivers === 0) {
      this.settle(command.id, null);
      return finish(command.id, 'not_delivered', 'No client is subscribed to camera:command', v);
    }

    const ack = await ackPromise;
    if (!ack)
      return finish(
        command.id,
        'timeout',
        `No acknowledgement within ${this.opts.ackTimeoutMs} ms`,
        v,
      );
    return finish(command.id, ack.status, ack.reason ?? null, v);
  }

  private onAck(message: string): void {
    let ack: CameraAck;
    try {
      ack = JSON.parse(message) as CameraAck;
    } catch {
      return;
    }
    if (!ack.id) return;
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
