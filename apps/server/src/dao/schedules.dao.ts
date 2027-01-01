import type {
  Availability,
  CorrectionField,
  CorrectionTarget,
  PositionRole,
  CandidateKind,
  Slot,
  SuggestionKind,
  ScheduleChangeAction,
  ScheduleChangeKind,
  ScheduleChangeScope,
  ScheduleStatus,
} from '@iracing-engineer/types';
import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';
import { shownNameOf } from '../dto/users.dto.js';
import { ScheduleError } from '../errors/schedule-error.js';
import type { ScheduleSettingsFields } from '../utils/schedule-settings.utils.js';
import { groupScope } from '../utils/schedule-undo.utils.js';

type Collections = Db['orm']['public'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type ScheduleRow = RowOf<Collections['Schedules']>;
export type ScheduleMemberRow = RowOf<Collections['ScheduleMembers']>;
export type ScheduleChangeRow = RowOf<Collections['ScheduleChanges']>;
export type SchedulePositionRow = RowOf<Collections['SchedulePositions']>;
export type ScheduleChangeGroupRow = RowOf<Collections['ScheduleChangeGroups']>;
export type ScheduleCorrectionRow = RowOf<Collections['ScheduleCorrections']>;

/** Which recorded value of the linked Race session a correction replaces (Docs/Specs/schedule-corrections.md §1). */
export interface CorrectionKey {
  sessionKey: string;
  target: CorrectionTarget;
  targetKey: string;
  field: CorrectionField;
}

export interface NewCorrection extends CorrectionKey {
  value: unknown;
  userId: number;
}

/**
 * What kind of write a group records: an edit unless it undoes another group, restores the positions or applies a
 * generated plan (with the candidate it was).
 */
export interface GroupMeta {
  action?: ScheduleChangeAction;
  revertsId?: bigint;
  restoreToId?: bigint;
  /** A generated plan's candidate, or a re-plan's suggestion (Docs/Specs/schedule-replan.md §3). */
  candidate?: CandidateKind | SuggestionKind;
}

/** A page of the change log: its groups, newest first, their entries, and the names of the users in them. */
export interface ScheduleGroupPage {
  groups: ScheduleChangeGroupRow[];
  entries: ScheduleChangeRow[];
  /** The groups that undid groups on the page, for "Undone by". */
  undoers: ScheduleChangeGroupRow[];
  names: ReadonlyMap<number, string>;
}

/** A member's own settings for the schedule (Docs/Specs/schedule-signup.md §1). */
export interface MemberFields {
  availability?: Availability;
  availabilitySetAt?: Date;
  preferredHours?: number[];
  timeZone?: string | null;
  targetStints?: number | null;
  preferencesSetAt?: Date;
  alertLeadMin?: number;
  fairShareOptOut?: boolean;
}

/** Which positions to clear: a member's, or every one on a slot after `afterSlot`. */
/** A member's positions (after a slot, when given), or every position after a slot. */
export type PositionClear = { userId: number; afterSlot?: number } | { afterSlot: number };

/** A change log entry to write; the schedule is the one being written. */
export interface NewScheduleChange {
  userId: number | null;
  scope: ScheduleChangeScope;
  kind: ScheduleChangeKind;
  target: string | null;
  before: unknown;
  after: unknown;
}

export type ScheduleFieldsUpdate = Partial<ScheduleSettingsFields> & {
  status?: ScheduleStatus;
  linkState?: string;
  sessionBase?: string | null;
  carIdx?: number | null;
  linkedAt?: Date | null;
  raceEndedAt?: Date | null;
  planState?: 'on' | 'off';
  offPlanSince?: Date | null;
  lockedThrough?: number;
  slotPlan?: Slot[] | null;
  discordGuildId?: string | null;
  discordChannelId?: string | null;
};

/** One schedule, locked for the length of a write: what it holds, and the changes that can be made to it. */
export interface ScheduleWriter {
  readonly row: ScheduleRow;
  readonly members: readonly ScheduleMemberRow[];
  /** The positions as the write began. */
  readonly positions: readonly SchedulePositionRow[];
  /** The pinned slots as the write began. */
  readonly pins: readonly number[];
  update(fields: ScheduleFieldsUpdate): Promise<void>;
  addMember(userId: number, colour: string, fields?: MemberFields): Promise<void>;
  removeMember(userId: number): Promise<void>;
  updateMember(userId: number, fields: MemberFields): Promise<void>;
  /** Puts a member on a position, or clears it with null. */
  setPosition(slotNo: number, role: PositionRole, userId: number | null): Promise<void>;
  clearPositions(which: PositionClear): Promise<void>;
  /** Pins or unpins a slot. */
  setPin(slotNo: number, pinned: boolean, userId: number): Promise<void>;
  /** The positions as they are now, within the write. */
  currentPositions(): Promise<SchedulePositionRow[]>;
  /** A user's stored app preferences (`users.preferences`), for the saved driving set. */
  savedPreferences(userId: number): Promise<unknown>;
  /** Writes one change group with its entries (one write is one group), resolving to its id; nothing for none. */
  log(changes: readonly NewScheduleChange[], meta?: GroupMeta): Promise<bigint | null>;
  /** One of this schedule's change groups with its entries, or null. */
  group(
    groupId: bigint,
  ): Promise<{ group: ScheduleChangeGroupRow; entries: ScheduleChangeRow[] } | null>;
  /** Every entry of this schedule on any of `targets`, oldest first. */
  entriesOnTargets(targets: readonly string[]): Promise<ScheduleChangeRow[]>;
  /** Every position and pin entry written after group `groupId`, oldest first: what a restore replays. */
  planEntriesAfter(groupId: bigint): Promise<ScheduleChangeRow[]>;
  /** The id of this schedule's newest change group, 0 before any: what `ScheduleDetail.lastGroupId` reports. */
  lastGroupId(): Promise<bigint>;
  /** Marks a group undone by the group that reverted it. */
  markUndone(groupId: bigint, by: bigint): Promise<void>;
  /** The correction on one recorded value, or null. */
  correction(key: CorrectionKey): Promise<ScheduleCorrectionRow | null>;
  /** This schedule's corrections of a session's stops: one stop may be named by entry times a little apart. */
  stopCorrections(sessionKey: string): Promise<ScheduleCorrectionRow[]>;
  /** Sets a correction, replacing the one already on that value. */
  setCorrection(c: NewCorrection): Promise<void>;
  removeCorrection(key: CorrectionKey): Promise<void>;
  /** The shown names of some users, for a refusal that names who made a change. */
  namesOf(ids: readonly (number | null)[]): Promise<ReadonlyMap<number, string>>;
  remove(): Promise<void>;
}

/** A schedule with what its DTOs need: members by join time, its newest change group, and the names of those users. */
export interface ScheduleBundle {
  row: ScheduleRow;
  members: ScheduleMemberRow[];
  positions: SchedulePositionRow[];
  /** Pinned slot numbers, in order (Docs/Specs/schedule-locks-pins.md §2). */
  pins: number[];
  last: ScheduleChangeGroupRow | null;
  names: ReadonlyMap<number, string>;
  /** The linked session's newest key and the team's car in it; only `detail` reads it. */
  linkInfo?: LinkInfo | null;
}

/** A Live, linked schedule as race control lists it. */
export interface LiveScheduleRow {
  id: number;
  name: string;
  sessionBase: string;
  carIdx: number | null;
}

/** A schedule with a session link, armed or bound: what the binder keeps (Docs/Specs/schedule-session-link.md §2). */
export interface LinkedSchedule {
  id: number;
  ownerId: number;
  status: string;
  linkState: 'armed' | 'linked';
  sessionBase: string | null;
  carIdx: number | null;
  startsAt: Date | null;
  durationMin: number | null;
  memberIds: number[];
}

/** What the schedule page shows of its linked session (Docs/Specs/schedule-session-link.md §1). */
export interface LinkInfo {
  session: {
    sessionKey: string;
    trackName: string | null;
    sessionType: string | null;
    endedAt: Date | null;
  } | null;
  car: { carNumber: string | null; teamName: string | null } | null;
}

export interface NewSchedule {
  ownerId: number;
  inviteToken: string;
  colour: string;
  fields: Partial<ScheduleSettingsFields> & {
    discordGuildId?: string | null;
    discordChannelId?: string | null;
  };
  changes: readonly NewScheduleChange[];
}

const byJoined = (a: ScheduleMemberRow, b: ScheduleMemberRow) =>
  a.joinedAt.getTime() - b.joinedAt.getTime();

/** The insert values of a log entry. `createAll` is lazy, so the caller must await what this feeds. */
function changeRows(scheduleId: number, groupId: bigint, changes: readonly NewScheduleChange[]) {
  return changes.map((c) => ({
    scheduleId,
    groupId,
    userId: c.userId,
    scope: c.scope,
    kind: c.kind,
    target: c.target,
    before: c.before as ScheduleChangeRow['before'],
    after: c.after as ScheduleChangeRow['after'],
  }));
}

/** Writes a change group and its entries in the transaction `tx`; resolves to the group's id, or null for none. */
async function insertGroup(
  tx: Tx,
  scheduleId: number,
  changes: readonly NewScheduleChange[],
  meta: GroupMeta = {},
): Promise<bigint | null> {
  if (changes.length === 0) return null;
  const group = await tx.orm.public.ScheduleChangeGroups.create({
    scheduleId,
    userId: changes[0].userId,
    scope: groupScope(changes),
    action: meta.action ?? 'edit',
    revertsId: meta.revertsId ?? null,
    restoreToId: meta.restoreToId ?? null,
    candidate: meta.candidate ?? null,
  });
  await tx.orm.public.ScheduleChanges.createAll(changeRows(scheduleId, group.id, changes));
  return group.id;
}

/** The shown names of some users. */
async function namesOf(
  db: Pick<Tx, 'orm'>,
  ids: readonly (number | null)[],
): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((id): id is number => id !== null))];
  if (unique.length === 0) return new Map();
  const users = await db.orm.public.Users.where((u) => u.id.in(unique)).all();
  return new Map(users.map((u) => [u.id, shownNameOf(u)]));
}

/** Every entry of a schedule on any of `targets`, oldest first: what undo and the history's S5 links read. */
async function entriesOnTargets(
  db: Pick<Tx, 'orm'>,
  scheduleId: number,
  targets: readonly string[],
): Promise<ScheduleChangeRow[]> {
  if (targets.length === 0) return [];
  return await db.orm.public.ScheduleChanges.where({ scheduleId })
    .where((c) => c.target.in([...targets]))
    .orderBy([(c) => c.id.asc()])
    .all();
}

/**
 * Schedules, their members, positions and change log (Docs/Specs/schedule-core.md, schedule-signup.md,
 * schedule-undo-live.md). Every write runs in one transaction that starts by locking the schedule's row, so writes to
 * one schedule happen one at a time and each commits with its change group.
 */
export class SchedulesDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): SchedulesDao {
    return new SchedulesDao(db);
  }

  /** The schedules whose alerts are checked: Final or Live, with a channel. */
  async alerting(): Promise<ScheduleRow[]> {
    const rows = await this.db.orm.public.Schedules.where((r) =>
      r.status.in(['final', 'live']),
    ).all();
    return rows.filter((r) => r.discordChannelId !== null);
  }

  /** Keeps the turn times of the last forecast made while the car ran normally; `updatedAt` stays put. */
  async saveAlertTimes(id: number, times: unknown): Promise<void> {
    await this.db.orm.public.Schedules.where({ id }).update({
      alertTimes: times as ScheduleRow['alertTimes'],
    });
  }

  /** Keeps what has been asked about each repair; `updatedAt` stays put. */
  async saveRepairAsks(id: number, asks: unknown): Promise<void> {
    await this.db.orm.public.Schedules.where({ id }).update({
      repairAsks: asks as ScheduleRow['repairAsks'],
    });
  }

  /** Keeps what the team was last told about the plan; `updatedAt` stays put. */
  async saveAnnounced(id: number, announced: unknown): Promise<void> {
    await this.db.orm.public.Schedules.where({ id }).update({
      announced: announced as ScheduleRow['announced'],
    });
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
      await insertGroup(tx, row.id, s.changes);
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
    const [members, positions, pinRows] = await Promise.all([
      tx.orm.public.ScheduleMembers.where({ scheduleId: id }).all(),
      currentPositions(),
      tx.orm.public.SchedulePins.where({ scheduleId: id }).all(),
    ]);
    return {
      row,
      members,
      positions,
      pins: pinRows.map((p) => p.slotNo).sort((a, b) => a - b),
      update: async ({ slotPlan, ...fields }) => {
        await tx.orm.public.Schedules.where({ id }).update({
          ...fields,
          ...(slotPlan === undefined
            ? {}
            : { slotPlan: slotPlan as unknown as ScheduleRow['slotPlan'] }),
          updatedAt: new Date(),
        });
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
        const theirs = 'userId' in which ? mine.where({ userId: which.userId }) : mine;
        const after = which.afterSlot;
        await (after === undefined ? theirs : theirs.where((p) => p.slotNo.gt(after)))
          // `delete` removes one row: a member or a shorter race can clear several.
          .deleteAll();
      },
      setPin: async (slotNo, pinned, userId) => {
        const Pins = tx.orm.public.SchedulePins;
        if (!pinned) {
          await Pins.where({ scheduleId: id, slotNo }).delete();
          return;
        }
        const at = new Date();
        await Pins.upsert({
          create: { scheduleId: id, slotNo, userId, at },
          update: { userId, at },
          conflictOn: { scheduleId: id, slotNo },
        });
      },
      currentPositions,
      savedPreferences: async (userId) =>
        (await tx.orm.public.Users.where({ id: userId }).first())?.preferences ?? null,
      log: (changes, meta) => insertGroup(tx, id, changes, meta),
      group: async (groupId) => {
        const group = await tx.orm.public.ScheduleChangeGroups.where({
          id: groupId,
          scheduleId: id,
        }).first();
        if (!group) return null;
        const entries = await tx.orm.public.ScheduleChanges.where({ groupId })
          .orderBy([(c) => c.id.asc()])
          .all();
        return { group, entries };
      },
      entriesOnTargets: (targets) => entriesOnTargets(tx, id, targets),
      planEntriesAfter: async (groupId) =>
        await tx.orm.public.ScheduleChanges.where({ scheduleId: id })
          .where((c) => c.kind.in(['position', 'pin']))
          .where((c) => c.groupId.gt(groupId))
          .orderBy([(c) => c.id.asc()])
          .all(),
      namesOf: (ids) => namesOf(tx, ids),
      lastGroupId: async () =>
        (
          await tx.orm.public.ScheduleChangeGroups.where({ scheduleId: id })
            .orderBy([(g) => g.id.desc()])
            .first()
        )?.id ?? 0n,
      markUndone: async (groupId, by) => {
        await tx.orm.public.ScheduleChangeGroups.where({ id: groupId, scheduleId: id }).update({
          undoneById: by,
        });
      },
      correction: async (key) =>
        await tx.orm.public.ScheduleCorrections.where({ ...key, scheduleId: id }).first(),
      stopCorrections: async (sessionKey) =>
        await tx.orm.public.ScheduleCorrections.where({
          scheduleId: id,
          sessionKey,
          target: 'stop',
        }).all(),
      setCorrection: async ({ userId, value: raw, ...key }) => {
        const value = raw as ScheduleCorrectionRow['value'];
        const at = new Date();
        await tx.orm.public.ScheduleCorrections.upsert({
          create: { ...key, scheduleId: id, value, userId, at },
          update: { value, userId, at },
          conflictOn: { ...key, scheduleId: id },
        });
      },
      removeCorrection: async (key) => {
        await tx.orm.public.ScheduleCorrections.where({ ...key, scheduleId: id }).delete();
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
    return { ...bundle, linkInfo: await this.#linkInfo(row) };
  }

  /** Every schedule with an armed or bound link, with its members. */
  async linkedSchedules(): Promise<LinkedSchedule[]> {
    const rows = await this.db.orm.public.Schedules.where((r) =>
      r.linkState.in(['armed', 'linked']),
    ).all();
    return this.#linked(rows);
  }

  /** The Live, linked schedules a user is a member of (L7): race control's choice. */
  async liveSchedulesOf(userId: number): Promise<LiveScheduleRow[]> {
    const mine = await this.db.orm.public.ScheduleMembers.where({ userId }).all();
    if (mine.length === 0) return [];
    const rows = await this.db.orm.public.Schedules.where((r) =>
      r.id.in(mine.map((m) => m.scheduleId)),
    ).all();
    return rows
      .filter((r) => r.status === 'live' && r.linkState === 'linked' && r.sessionBase !== null)
      .sort((a, b) => a.id - b.id)
      .map((r) => ({ id: r.id, name: r.name, sessionBase: r.sessionBase!, carIdx: r.carIdx }));
  }

  /** One schedule's link, or null when it has none (or is gone). */
  async linkedSchedule(id: number): Promise<LinkedSchedule | null> {
    const row = await this.db.orm.public.Schedules.where({ id }).first();
    if (!row || row.linkState === 'none') return null;
    const [linked] = await this.#linked([row]);
    return linked;
  }

  /** A schedule's corrections of one session's records, oldest first, with the names of who made them. */
  async correctionsOf(
    scheduleId: number,
    sessionKey: string,
  ): Promise<{ rows: ScheduleCorrectionRow[]; names: Map<number, string> }> {
    const rows = await this.db.orm.public.ScheduleCorrections.where({ scheduleId, sessionKey })
      .orderBy([(c) => c.id.asc()])
      .all();
    return { rows, names: await this.#namesOf(rows.map((r) => r.userId)) };
  }

  /** The linked iRacing accounts of some users: iRacing id → user id. */
  /** Schedules linked to this car of a subsession, the most recently linked first. */
  async linkedIdsFor(sessionBase: string, carIdx: number): Promise<number[]> {
    const rows = await this.db.orm.public.Schedules.where((s) => s.sessionBase.eq(sessionBase))
      .where((s) => s.carIdx.eq(carIdx))
      .where((s) => s.linkState.eq('linked'))
      .orderBy([(s) => s.linkedAt.desc()])
      .all();
    return rows.map((r) => r.id);
  }

  async iracingIdsOf(userIds: readonly number[]): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const users = await this.db.orm.public.Users.where((u) => u.id.in([...userIds])).all();
    return new Map(users.flatMap((u) => (u.iracing_id ? [[u.iracing_id, u.id] as const] : [])));
  }

  async #linked(rows: readonly ScheduleRow[]): Promise<LinkedSchedule[]> {
    if (rows.length === 0) return [];
    const members = await this.db.orm.public.ScheduleMembers.where((m) =>
      m.scheduleId.in(rows.map((r) => r.id)),
    ).all();
    return rows.map((r) => ({
      id: r.id,
      ownerId: r.ownerId,
      status: r.status,
      linkState: r.linkState as 'armed' | 'linked',
      sessionBase: r.sessionBase,
      carIdx: r.carIdx,
      startsAt: r.startsAt,
      durationMin: r.durationMin,
      memberIds: members.filter((m) => m.scheduleId === r.id).map((m) => m.userId),
    }));
  }

  /** The newest session of the linked subsession, and the team's car in it. */
  async #linkInfo(row: ScheduleRow): Promise<LinkInfo | null> {
    if (row.sessionBase === null) return null;
    const base = row.sessionBase;
    const session = await this.db.orm.public.Sessions.where((s) => s.sessionKey.like(`${base}:%`))
      .orderBy([(s) => s.startedAt.desc()])
      .first();
    const car =
      session && row.carIdx !== null
        ? await this.db.orm.public.SessionCars.where({
            sessionKey: session.sessionKey,
            carIdx: row.carIdx,
          }).first()
        : null;
    return {
      session: session && {
        sessionKey: session.sessionKey,
        trackName: session.trackName,
        sessionType: session.sessionType,
        endedAt: session.endedAt,
      },
      car: car && { carNumber: car.carNumber, teamName: car.teamName },
    };
  }

  /** Every schedule the user is a member of, unordered. */
  async listFor(userId: number): Promise<ScheduleBundle[]> {
    const mine = await this.db.orm.public.ScheduleMembers.where({ userId }).all();
    if (mine.length === 0) return [];
    const ids = mine.map((m) => m.scheduleId);
    const rows = await this.db.orm.public.Schedules.where((s) => s.id.in(ids)).all();
    return this.#bundles(rows);
  }

  /** A page of change groups, newest first: older than `before`, or newer than `after`, when given. */
  async groups(
    scheduleId: number,
    page: { before: bigint | null; after: bigint | null },
    limit: number,
  ): Promise<ScheduleGroupPage> {
    const { before, after } = page;
    let query = this.db.orm.public.ScheduleChangeGroups.where({ scheduleId });
    if (before !== null) query = query.where((g) => g.id.lt(before));
    if (after !== null) query = query.where((g) => g.id.gt(after));
    const groups = await query
      .orderBy([(g) => g.id.desc()])
      .limit(limit)
      .all();
    if (groups.length === 0) return { groups, entries: [], undoers: [], names: new Map() };
    const ids = groups.map((g) => g.id);
    const undoerIds = groups.flatMap((g) => (g.undoneById === null ? [] : [g.undoneById]));
    const [entries, undoers] = await Promise.all([
      this.db.orm.public.ScheduleChanges.where((c) => c.groupId.in(ids))
        .orderBy([(c) => c.id.asc()])
        .all(),
      undoerIds.length === 0
        ? Promise.resolve([])
        : this.db.orm.public.ScheduleChangeGroups.where((g) => g.id.in(undoerIds)).all(),
    ]);
    const names = await this.#namesOf([...groups, ...undoers].map((g) => g.userId));
    return { groups, entries, undoers, names };
  }

  /** Every entry of the schedule on any of `targets`, oldest first, with the names of their authors. */
  async entriesOnTargets(
    scheduleId: number,
    targets: readonly string[],
  ): Promise<{ entries: ScheduleChangeRow[]; names: ReadonlyMap<number, string> }> {
    const entries = await entriesOnTargets(this.db, scheduleId, targets);
    return { entries, names: await this.#namesOf(entries.map((e) => e.userId)) };
  }

  async #bundles(rows: readonly ScheduleRow[]): Promise<ScheduleBundle[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [members, positions, pins, lasts] = await Promise.all([
      this.db.orm.public.ScheduleMembers.where((m) => m.scheduleId.in(ids)).all(),
      this.db.orm.public.SchedulePositions.where((p) => p.scheduleId.in(ids)).all(),
      this.db.orm.public.SchedulePins.where((p) => p.scheduleId.in(ids)).all(),
      this.db.orm.public.ScheduleChangeGroups.where((g) => g.scheduleId.in(ids))
        .orderBy([(g) => g.scheduleId.asc(), (g) => g.id.desc()])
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
      pins: pins
        .filter((p) => p.scheduleId === row.id)
        .map((p) => p.slotNo)
        .sort((a, b) => a - b),
      last: lasts.find((c) => c.scheduleId === row.id) ?? null,
      names,
    }));
  }

  #namesOf(ids: readonly (number | null)[]): Promise<Map<number, string>> {
    return namesOf(this.db, ids);
  }
}
