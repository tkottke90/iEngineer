import type { NamespacedLogger } from '@tkottke90/logger';
import type { LinkedSchedule } from '../../dao/schedules.dao.js';
import { inLinkWindow } from '../../utils/schedule-link.utils.js';
import type { ClientRegistry } from '../client-registry.js';
import type { SessionContext } from '../session-context.js';
import type { SessionRegistry } from '../session-registry.js';
import type { SessionMembership } from '../session-membership.js';
import type { ScheduleService } from './schedule-service.js';

// The binder (Docs/Specs/schedule-session-link.md §2): ties schedules to their sessions as telemetry arrives. It binds
// an armed link to the owner's session on race day, finds the team's car (L2), and keeps the members' access to the
// linked subsession (AS4): `user_sessions` rows with the `schedule` source, and the live membership hash. It runs beside
// the live path, so a failure is logged and never thrown.

export interface ScheduleLinksDeps {
  registry: Pick<SessionRegistry, 'onTransition' | 'onChange' | 'list'>;
  owners: Pick<ClientRegistry, 'ownerOf'>;
  membership: Pick<SessionMembership, 'joinSchedule' | 'release'>;
  schedules: Pick<ScheduleService, 'bindLink' | 'setLinkCar'>;
  dao: {
    linkedSchedules(): Promise<LinkedSchedule[]>;
    linkedSchedule(id: number): Promise<LinkedSchedule | null>;
    iracingIdsOf(userIds: readonly number[]): Promise<Map<string, number>>;
    syncSchedule(
      base: string,
      wanted: readonly { userId: number; carIdx: number | null }[],
    ): Promise<void>;
  };
  now?: () => number;
  logger: NamespacedLogger;
  /** Users whose Live schedules changed (status, link, car or roster), for race control to re-scope their sockets. */
  onViewersChanged?: (userIds: readonly number[]) => void;
}

/** Which car holds the most of `members` among the drivers, ties to the owner's car then the lower index (L2). */
export function teamCarOf(
  drivers: readonly { car_idx: number; user_id?: number }[],
  members: ReadonlyMap<string, number>,
  ownerId: number,
): number | null {
  const counts = new Map<number, { members: number; owner: boolean }>();
  for (const d of drivers) {
    if (d.user_id === undefined) continue;
    const userId = members.get(String(d.user_id));
    if (userId === undefined) continue;
    const tally = counts.get(d.car_idx) ?? { members: 0, owner: false };
    tally.members++;
    tally.owner ||= userId === ownerId;
    counts.set(d.car_idx, tally);
  }
  const ranked = [...counts].sort(
    ([carA, a], [carB, b]) =>
      b.members - a.members || Number(b.owner) - Number(a.owner) || carA - carB,
  );
  return ranked[0]?.[0] ?? null;
}

/** Whether a change to a schedule can change what its members' race control shows. */
function viewChanged(was: LinkedSchedule | null, now: LinkedSchedule | null): boolean {
  const key = (s: LinkedSchedule | null) =>
    s && JSON.stringify([s.status, s.linkState, s.sessionBase, s.carIdx, s.memberIds]);
  return key(was) !== key(now);
}

export class ScheduleLinks {
  readonly #schedules = new Map<number, LinkedSchedule>();
  /** The members' iRacing accounts per schedule, loaded when it binds: iRacing id → user id. */
  readonly #accounts = new Map<number, Map<string, number>>();
  /** The users this binder put in each live session's hash, so it can release the ones no longer wanted. */
  readonly #joined = new Map<string, Set<number>>();
  readonly #stops: (() => void)[] = [];
  readonly #now: () => number;

  constructor(private readonly deps: ScheduleLinksDeps) {
    this.#now = deps.now ?? Date.now;
  }

  /** Loads every armed and bound link, then follows the sessions. Run before the registry recovers its sessions. */
  async start(): Promise<void> {
    try {
      for (const s of await this.deps.dao.linkedSchedules()) this.#schedules.set(s.id, s);
    } catch (err) {
      this.deps.logger.warn('Loading schedule links failed', { error: String(err) });
    }
    this.#stops.push(
      this.deps.registry.onTransition((t, context) => {
        if (t.started) void this.#onStarted(context);
      }),
      this.deps.registry.onChange((reason, context) => {
        if (reason === 'session_event') void this.#findCars(context);
      }),
    );
  }

  stop(): void {
    for (const stop of this.#stops.splice(0)) stop();
  }

  /**
   * After the registry recovers its sessions, which fires no transitions: fix the access of every linked subsession
   * that is live again, and look for any car still unknown.
   */
  async resyncLive(): Promise<void> {
    const bases = new Set(
      [...this.#schedules.values()].flatMap((s) =>
        s.linkState === 'linked' && s.sessionBase ? [s.sessionBase] : [],
      ),
    );
    for (const context of this.deps.registry.list()) {
      if (context.base === null || !bases.has(context.base)) continue;
      await this.#findCars(context);
      try {
        await this.#sync(context.base);
      } catch (err) {
        this.deps.logger.warn('Resyncing schedule access failed', { error: String(err) });
      }
    }
  }

  /** A schedule changed (its link, roster, status, or it was deleted): follow it, and fix its subsession's access. */
  async onScheduleChanged(id: number): Promise<void> {
    try {
      const was = this.#schedules.get(id) ?? null;
      const before = was?.sessionBase ?? null;
      const now = await this.deps.dao.linkedSchedule(id);
      if (now) this.#schedules.set(id, now);
      else this.#schedules.delete(id);
      const after = now?.sessionBase ?? null;
      if (viewChanged(was, now)) {
        this.deps.onViewersChanged?.([
          ...new Set([...(was?.memberIds ?? []), ...(now?.memberIds ?? [])]),
        ]);
      }
      if (before !== null && before !== after) await this.#sync(before);
      if (after !== null) await this.#sync(after);
    } catch (err) {
      this.deps.logger.warn('Following a schedule change failed', { id, error: String(err) });
    }
  }

  /** A session of a subsession started: bind the owners' armed links that are on race day, then fix access. */
  async #onStarted(context: SessionContext): Promise<void> {
    const base = context.base;
    if (base === null) return;
    try {
      const owners = new Set(context.clients().map((c) => this.deps.owners.ownerOf(c)));
      for (const s of [...this.#schedules.values()]) {
        if (s.linkState !== 'armed' || !owners.has(s.ownerId)) continue;
        if (!inLinkWindow(s, this.#now())) continue;
        if (await this.deps.schedules.bindLink(s.id, base)) await this.#reload(s.id);
      }
      await this.#findCars(context);
      await this.#sync(base);
    } catch (err) {
      this.deps.logger.warn('Binding a schedule link failed', { base, error: String(err) });
    }
  }

  /** While a schedule on this subsession has no car, look for its members among the drivers (L2). */
  async #findCars(context: SessionContext): Promise<void> {
    const base = context.base;
    if (base === null) return;
    try {
      for (const s of this.#linkedOn(base)) {
        if (s.carIdx !== null) continue;
        let accounts = this.#accounts.get(s.id);
        if (!accounts) {
          accounts = await this.deps.dao.iracingIdsOf(s.memberIds);
          this.#accounts.set(s.id, accounts);
        }
        const drivers = context.telemetry.sessionInfo?.drivers ?? [];
        const ownClient = context.clients().find((c) => this.deps.owners.ownerOf(c) === s.ownerId);
        const car =
          teamCarOf(drivers, accounts, s.ownerId) ??
          (ownClient === undefined ? null : context.sources.carOf(ownClient));
        if (car === null) continue;
        if (await this.deps.schedules.setLinkCar(s.id, base, car)) {
          await this.#reload(s.id);
          await this.#sync(base);
        }
      }
    } catch (err) {
      this.deps.logger.warn('Finding a schedule’s car failed', { base, error: String(err) });
    }
  }

  /**
   * Gives every member of every schedule linked to `base` its sessions, and takes them from anyone else: the rows, and
   * the hash of each live session of the base. Worked out for the whole base, so two schedules on one subsession never
   * remove each other's members.
   */
  async #sync(base: string): Promise<void> {
    const wanted = new Map<number, number | null>();
    for (const s of this.#linkedOn(base)) {
      for (const userId of s.memberIds) if (!wanted.has(userId)) wanted.set(userId, s.carIdx);
    }
    await this.deps.dao.syncSchedule(
      base,
      [...wanted].map(([userId, carIdx]) => ({ userId, carIdx })),
    );
    for (const context of this.deps.registry.list()) {
      const key = context.key;
      if (context.base !== base || key === null) continue;
      const joined = this.#joined.get(key) ?? new Set<number>();
      for (const [userId, carIdx] of wanted) {
        await this.deps.membership.joinSchedule(key, userId, carIdx);
        joined.add(userId);
      }
      for (const userId of [...joined]) {
        if (wanted.has(userId)) continue;
        await this.deps.membership.release(key, userId);
        joined.delete(userId);
      }
      this.#joined.set(key, joined);
    }
  }

  /** One linked or armed schedule, as the binder last loaded it. */
  get(id: number): LinkedSchedule | undefined {
    return this.#schedules.get(id);
  }

  /** The schedules linked and Live: the ones whose plan state is watched (Docs/Specs/schedule-off-plan.md §3). */
  live(): LinkedSchedule[] {
    return [...this.#schedules.values()].filter(
      (s) => s.linkState === 'linked' && s.status === 'live',
    );
  }

  /** The schedules linked to a subsession: whose actuals a write for it may change. */
  linkedOn(base: string): readonly LinkedSchedule[] {
    return this.#linkedOn(base);
  }

  #linkedOn(base: string): LinkedSchedule[] {
    return [...this.#schedules.values()].filter(
      (s) => s.linkState === 'linked' && s.sessionBase === base,
    );
  }

  async #reload(id: number): Promise<void> {
    const now = await this.deps.dao.linkedSchedule(id);
    if (now) this.#schedules.set(id, now);
    else this.#schedules.delete(id);
  }
}
