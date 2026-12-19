import type {
  Availability,
  PositionRole,
  ScheduleChangeKind,
  ScheduleChangeScope,
  ScheduleStatus,
} from '@iracing-engineer/types';
import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';
import { shownNameOf } from '../dto/users.dto.js';
import { ScheduleError } from '../errors/schedule-error.js';
import type { ScheduleSettingsFields } from '../utils/schedule-settings.utils.js';

type Collections = Db['orm']['public'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type ScheduleRow = RowOf<Collections['Schedules']>;
export type ScheduleMemberRow = RowOf<Collections['ScheduleMembers']>;
export type ScheduleChangeRow = RowOf<Collections['ScheduleChanges']>;
export type SchedulePositionRow = RowOf<Collections['SchedulePositions']>;

/** A member's own settings for the schedule (Docs/Specs/schedule-signup.md §1). */
export interface MemberFields {
  availability?: Availability;
  availabilitySetAt?: Date;
  preferredHours?: number[];
  timeZone?: string | null;
  targetStints?: number | null;
  preferencesSetAt?: Date;
  alertLeadMin?: number;
}

/** Which positions to clear: a member's, or every one on a slot after `afterSlot`. */
export type PositionClear = { userId: number } | { afterSlot: number };

/** A change log entry to write; the schedule is the one being written. */
export interface NewScheduleChange {
  userId: number | null;
  scope: ScheduleChangeScope;
  kind: ScheduleChangeKind;
  target: string | null;
  before: unknown;
  after: unknown;
}

export type ScheduleFieldsUpdate = Partial<ScheduleSettingsFields> & { status?: ScheduleStatus };

/** One schedule, locked for the length of a write: what it holds, and the changes that can be made to it. */
export interface ScheduleWriter {
  readonly row: ScheduleRow;
  readonly members: readonly ScheduleMemberRow[];
  /** The positions as the write began. */
  readonly positions: readonly SchedulePositionRow[];
  update(fields: ScheduleFieldsUpdate): Promise<void>;
  addMember(userId: number, colour: string, fields?: MemberFields): Promise<void>;
  removeMember(userId: number): Promise<void>;
  updateMember(userId: number, fields: MemberFields): Promise<void>;
  /** Puts a member on a position, or clears it with null. */
  setPosition(slotNo: number, role: PositionRole, userId: number | null): Promise<void>;
  clearPositions(which: PositionClear): Promise<void>;
  /** The positions as they are now, within the write. */
  currentPositions(): Promise<SchedulePositionRow[]>;
  /** A user's stored app preferences (`users.preferences`), for the saved driving set. */
  savedPreferences(userId: number): Promise<unknown>;
  log(changes: readonly NewScheduleChange[]): Promise<void>;
  remove(): Promise<void>;
}

/** A schedule with what its DTOs need: members by join time, its newest change, and the names of those users. */
export interface ScheduleBundle {
  row: ScheduleRow;
  members: ScheduleMemberRow[];
  positions: SchedulePositionRow[];
  last: ScheduleChangeRow | null;
  names: ReadonlyMap<number, string>;
}

export interface NewSchedule {
  ownerId: number;
  inviteToken: string;
  colour: string;
  fields: Partial<ScheduleSettingsFields>;
  changes: readonly NewScheduleChange[];
}

const byJoined = (a: ScheduleMemberRow, b: ScheduleMemberRow) =>
  a.joinedAt.getTime() - b.joinedAt.getTime();

/** The insert values of a log entry. `createAll` is lazy, so the caller must await what this feeds. */
function changeRows(scheduleId: number, changes: readonly NewScheduleChange[]) {
  return changes.map((c) => ({
    scheduleId,
    userId: c.userId,
    scope: c.scope,
    kind: c.kind,
    target: c.target,
    before: c.before as ScheduleChangeRow['before'],
    after: c.after as ScheduleChangeRow['after'],
  }));
}

/**
 * Schedules, their members, positions and change log (Docs/Specs/schedule-core.md, schedule-signup.md). Every write runs in one
 * transaction that starts by locking the schedule's row, so writes to one schedule happen one at a time and each
 * commits with its log entries.
 */
export class SchedulesDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): SchedulesDao {
    return new SchedulesDao(db);
  }

  /** Creates a schedule with its owner as the first member and its first log entries; resolves to its id. */
  create(s: NewSchedule): Promise<number> {
    return this.db.transaction(async (tx) => {
      const row = await tx.orm.public.Schedules.create({
        ...s.fields,
        ownerId: s.ownerId,
        inviteToken: s.inviteToken,
      });
      await tx.orm.public.ScheduleMembers.create({
        scheduleId: row.id,
        userId: s.ownerId,
        colour: s.colour,
      });
      if (s.changes.length > 0) {
        await tx.orm.public.ScheduleChanges.createAll(changeRows(row.id, s.changes));
      }
      return row.id;
    });
  }

  /** Runs `fn` on the schedule, locked. No such schedule is `not_found`. */
  write<T>(id: number, fn: (w: ScheduleWriter) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) =>
      fn(await this.#lock(tx, await tx.orm.public.Schedules.where({ id }).forUpdate().first())),
    );
  }

  /** As write, finding the schedule by its invite token. */
  writeByToken<T>(token: string, fn: (w: ScheduleWriter) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) =>
      fn(
        await this.#lock(
          tx,
          await tx.orm.public.Schedules.where({ inviteToken: token }).forUpdate().first(),
        ),
      ),
    );
  }

  async #lock(tx: Tx, row: ScheduleRow | null): Promise<ScheduleWriter> {
    if (!row) throw new ScheduleError('not_found', 'No such schedule');
    const { id } = row;
    const Positions = tx.orm.public.SchedulePositions;
    const currentPositions = async () => await Positions.where({ scheduleId: id }).all();
    const [members, positions] = await Promise.all([
      tx.orm.public.ScheduleMembers.where({ scheduleId: id }).all(),
      currentPositions(),
    ]);
    return {
      row,
      members,
      positions,
      update: async (fields) => {
        await tx.orm.public.Schedules.where({ id }).update({ ...fields, updatedAt: new Date() });
      },
      addMember: async (userId, colour, fields = {}) => {
        await tx.orm.public.ScheduleMembers.create({ ...fields, scheduleId: id, userId, colour });
      },
      removeMember: async (userId) => {
        await tx.orm.public.ScheduleMembers.where({ scheduleId: id, userId }).delete();
      },
      updateMember: async (userId, fields) => {
        await tx.orm.public.ScheduleMembers.where({ scheduleId: id, userId }).update(fields);
      },
      setPosition: async (slotNo, role, userId) => {
        if (userId === null) {
          await Positions.where({ scheduleId: id, slotNo, role }).delete();
          return;
        }
        const updatedAt = new Date();
        await Positions.upsert({
          create: { scheduleId: id, slotNo, role, userId, updatedAt },
          update: { userId, updatedAt },
          conflictOn: { scheduleId: id, slotNo, role },
        });
      },
      clearPositions: async (which) => {
        const mine = Positions.where({ scheduleId: id });
        await (
          'userId' in which
            ? mine.where({ userId: which.userId })
            : mine.where((p) => p.slotNo.gt(which.afterSlot))
        ).delete();
      },
      currentPositions,
      savedPreferences: async (userId) =>
        (await tx.orm.public.Users.where({ id: userId }).first())?.preferences ?? null,
      log: async (changes) => {
        if (changes.length > 0) {
          await tx.orm.public.ScheduleChanges.createAll(changeRows(id, changes));
        }
      },
      remove: async () => {
        await tx.orm.public.Schedules.where({ id }).delete();
      },
    };
  }

  /** One schedule with its members, newest change and names, or null when there is none. */
  async detail(id: number): Promise<ScheduleBundle | null> {
    const row = await this.db.orm.public.Schedules.where({ id }).first();
    if (!row) return null;
    const [bundle] = await this.#bundles([row]);
    return bundle;
  }

  /** Every schedule the user is a member of, unordered. */
  async listFor(userId: number): Promise<ScheduleBundle[]> {
    const mine = await this.db.orm.public.ScheduleMembers.where({ userId }).all();
    if (mine.length === 0) return [];
    const ids = mine.map((m) => m.scheduleId);
    const rows = await this.db.orm.public.Schedules.where((s) => s.id.in(ids)).all();
    return this.#bundles(rows);
  }

  /** A page of the change log, newest first, older than `before` when given. */
  async changes(
    scheduleId: number,
    before: bigint | null,
    limit: number,
  ): Promise<{ rows: ScheduleChangeRow[]; names: ReadonlyMap<number, string> }> {
    let query = this.db.orm.public.ScheduleChanges.where({ scheduleId });
    if (before !== null) query = query.where((c) => c.id.lt(before));
    const rows = await query
      .orderBy([(c) => c.id.desc()])
      .limit(limit)
      .all();
    return { rows, names: await this.#namesOf(rows.map((r) => r.userId)) };
  }

  async #bundles(rows: readonly ScheduleRow[]): Promise<ScheduleBundle[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [members, positions, lasts] = await Promise.all([
      this.db.orm.public.ScheduleMembers.where((m) => m.scheduleId.in(ids)).all(),
      this.db.orm.public.SchedulePositions.where((p) => p.scheduleId.in(ids)).all(),
      this.db.orm.public.ScheduleChanges.where((c) => c.scheduleId.in(ids))
        .orderBy([(c) => c.scheduleId.asc(), (c) => c.id.desc()])
        .distinctOn('scheduleId')
        .all(),
    ]);
    const names = await this.#namesOf([
      ...rows.map((r) => r.ownerId),
      ...members.map((m) => m.userId),
      ...lasts.map((c) => c.userId),
    ]);
    return rows.map((row) => ({
      row,
      members: members.filter((m) => m.scheduleId === row.id).sort(byJoined),
      positions: positions.filter((p) => p.scheduleId === row.id),
      last: lasts.find((c) => c.scheduleId === row.id) ?? null,
      names,
    }));
  }

  async #namesOf(ids: readonly (number | null)[]): Promise<Map<number, string>> {
    const unique = [...new Set(ids.filter((id): id is number => id !== null))];
    if (unique.length === 0) return new Map();
    const users = await this.db.orm.public.Users.where((u) => u.id.in(unique)).all();
    return new Map(users.map((u) => [u.id, shownNameOf(u)]));
  }
}
