import { randomBytes } from 'node:crypto';
import {
  checkSlotPlan,
  CORRECTION_TARGET_OF,
  correctionTarget,
  HAND_SET_STATUSES,
  slotsOf,
  type ApplyPlanRequest,
  type DrivingPreferences,
  type ScheduleLinkChoice,
  type ScheduleLinkRequest,
  type HandSetStatus,
  type MySchedulePatch,
  type PositionAnswer,
  type PositionRole,
  type ScheduleChangePage,
  type ScheduleCorrectionKey,
  type ReplanRequest,
  type ScheduleDetail,
  type ScheduleListItem,
  type ScheduleSettingsPatch,
  type ScheduleStatus,
  type DiscordDestination,
  sameStop,
} from '@iracing-engineer/types';
import type {
  LiveScheduleRow,
  MemberFields,
  NewScheduleChange,
  ScheduleChangeGroupRow,
  ScheduleChangeRow,
  SchedulesDao,
  ScheduleWriter,
} from '../../dao/schedules.dao.js';
import {
  positionsOf,
  toScheduleChangeGroup,
  type GroupFacts,
  toScheduleDetail,
  toScheduleListItem,
} from '../../dto/schedules.dto.js';
import { ScheduleError, toScheduleError } from '../../errors/schedule-error.js';
import { actorOf, check, type ScheduleAction } from '../../utils/schedule-access.utils.js';
import { pickColour } from '../../utils/schedule-colours.utils.js';
import {
  copyName,
  diffSettings,
  fieldsOf,
  orderSchedules,
  planSlotsOf,
  settingsOf,
  slotPlanOf,
} from '../../utils/schedule-settings.utils.js';
import { linkWindow } from '../../utils/schedule-link.utils.js';
import {
  availabilityOf,
  checkAvailability,
  clearedEntries,
  drivingOf,
  memberChanges,
  positionTarget,
  savedDrivingOf,
} from '../../utils/schedule-signup.utils.js';
import {
  fairShareTarget,
  overwrites,
  pinTarget,
  restorePins,
  slotOfTarget,
  parseFairShareTarget,
  parsePositionTarget,
  restorePositions,
  undoCheck,
  type LogEntry,
  type LogGroup,
} from '../../utils/schedule-undo.utils.js';

/** A pin's change log entry (Docs/Specs/schedule-locks-pins.md §2). */
const pinEntry = (
  userId: number,
  slotNo: number,
  before: boolean,
  after: boolean,
): NewScheduleChange => ({
  userId,
  scope: 'plan',
  kind: 'pin',
  target: pinTarget(slotNo),
  before,
  after,
});

export const newInviteToken = (): string => randomBytes(16).toString('base64url');

const toLogEntry = (row: ScheduleChangeRow): LogEntry => ({
  id: row.id,
  groupId: row.groupId,
  userId: row.userId,
  scope: row.scope as LogEntry['scope'],
  kind: row.kind as LogEntry['kind'],
  target: row.target,
  before: row.before ?? null,
  after: row.after ?? null,
});

const toLogGroup = (row: ScheduleChangeGroupRow): LogGroup => ({
  id: row.id,
  userId: row.userId,
  scope: row.scope as LogGroup['scope'],
  undoneById: row.undoneById,
});

/** The writer, noting the id of each change group it logs. */
function tracking(w: ScheduleWriter, seen: { last: bigint | null }): ScheduleWriter {
  return {
    ...w,
    log: async (changes, meta) => {
      const groupId = await w.log(changes, meta);
      if (groupId !== null) seen.last = groupId;
      return groupId;
    },
  };
}

const targetsOf = (entries: readonly { target: string | null }[]): string[] => [
  ...new Set(entries.flatMap((e) => (e.target === null ? [] : [e.target]))),
];

/** A committed change to a schedule: its id and newest change group, or null when it was deleted. */
export type ScheduleChanged = (id: number, lastGroupId: string | null) => void;

type Dao = Pick<
  SchedulesDao,
  | 'create'
  | 'write'
  | 'writeByToken'
  | 'detail'
  | 'listFor'
  | 'groups'
  | 'entriesOnTargets'
  | 'liveSchedulesOf'
>;

/** A link change's log entry: the link before and after, as `{ state, sessionBase }`. */
const linkEntry = (
  userId: number,
  row: { linkState: string; sessionBase: string | null },
  after: { state: string; sessionBase: string | null },
): NewScheduleChange =>
  setup(userId, {
    kind: 'link',
    target: 'session',
    before: { state: row.linkState, sessionBase: row.sessionBase },
    after,
  });

/** A setup-scope log entry made by `userId`. */
const setup = (
  userId: number,
  entry: Omit<NewScheduleChange, 'userId' | 'scope'>,
): NewScheduleChange => ({ userId, scope: 'setup', ...entry });

/**
 * The endurance schedule core (Docs/Specs/schedule-core.md §2): every rule about who may do what, and what each
 * change logs. Permission is checked on the locked row inside each write, so a status change cannot slip between the
 * check and the write. A database outage becomes `unavailable` (503).
 */
export class ScheduleService {
  constructor(
    private readonly dao: Dao,
    private readonly newToken: () => string = newInviteToken,
    /**
     * Told after a write commits (Docs/Specs/schedule-undo-live.md §2, the live room): the schedule and its newest
     * change group, or null once it is deleted. Never told about a write that failed or changed nothing.
     */
    private readonly onChanged: ScheduleChanged = () => {},
    /** The owner's live sessions to link to (L5): the sessions they are bound to that are live now. */
    private readonly liveSessionsOf: (
      userId: number,
    ) => Promise<ScheduleLinkChoice[]> = async () => [],
  ) {}

  /** The schedules the user has joined, in the list's order (P15). */
  list(userId: number): Promise<ScheduleListItem[]> {
    return this.#run(async () =>
      orderSchedules((await this.dao.listFor(userId)).map((b) => toScheduleListItem(b, userId))),
    );
  }

  /** A new, empty Draft owned by the user (P1). */
  create(userId: number): Promise<ScheduleDetail> {
    return this.#run(async () => {
      const id = await this.dao.create({
        ownerId: userId,
        inviteToken: this.newToken(),
        colour: pickColour([]),
        fields: {},
        changes: [setup(userId, { kind: 'created', target: null, before: null, after: null })],
      });
      return this.#detail(id, userId);
    });
  }

  get(id: number, userId: number): Promise<ScheduleDetail> {
    return this.#run(() => this.#detail(id, userId));
  }

  /**
   * Changes the settings, logging one entry per changed field so each can be undone alone. A change that leaves fewer
   * slots clears the names on the slots it removes, in the same write, each clear logged.
   */
  patch(id: number, userId: number, patch: ScheduleSettingsPatch): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'editSetup', async (w) => {
      const logged = await this.#applySettings(w, userId, patch);
      if (logged.length > 0) await w.log(logged);
    });
  }

  /**
   * Reverts one change group (Docs/Specs/schedule-undo-live.md §1, Undo), refused when a later change touched what it
   * changed. The old values go back through the same paths as any write, as one new group that can itself be undone.
   */
  undo(id: number, userId: number, groupId: bigint): Promise<ScheduleDetail> {
    return this.#run(async () => {
      await this.#locked(id, async (w) => {
        const found = await w.group(groupId);
        if (!found) throw new ScheduleError('invalid', 'That change is not in this schedule');
        const { group, entries } = found;
        const later = (await w.entriesOnTargets(targetsOf(entries))).filter(
          (e) => e.groupId > group.id,
        );
        const verdict = undoCheck(
          toLogGroup(group),
          entries.map(toLogEntry),
          later.map(toLogEntry),
          this.#actor(w.row.ownerId, w.members, userId),
          w.row.status as ScheduleStatus,
          await w.namesOf(later.map((e) => e.userId)),
          (slotNo) => slotNo <= w.row.lockedThrough,
        );
        if (!verdict.ok) throw new ScheduleError(verdict.code, verdict.reason);
        const logged = await this.#revert(w, userId, entries);
        if (logged.length === 0) {
          throw new ScheduleError('invalid', 'Nothing in this change can be put back');
        }
        const undoId = await w.log(logged, { action: 'undo', revertsId: group.id });
        await w.markUndone(group.id, undoId!);
      });
      return this.#detail(id, userId);
    });
  }

  /**
   * Puts every position back to how it was right after group `to` (spec §1, Restore), as one group that can be
   * undone. Slots that no longer exist are skipped, and names no longer on the roster become open.
   */
  restore(id: number, userId: number, to: bigint): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'setPosition', async (w) => {
      if (!(await w.group(to))) {
        throw new ScheduleError('invalid', 'That point is not in this schedule');
      }
      const current = new Map(
        positionsOf(w.positions).map((p) => [positionTarget(p.slotNo, p.role), p.userId]),
      );
      const later = (await w.planEntriesAfter(to)).map(toLogEntry);
      const writes = restorePositions(
        positionsOf(w.positions),
        later,
        planSlotsOf(w.row).length,
        w.members.map((m) => m.userId),
        (slotNo) => slotNo <= w.row.lockedThrough,
      );
      const logged: NewScheduleChange[] = [];
      const pins = restorePins(
        w.pins,
        later,
        planSlotsOf(w.row).length,
        (slotNo) => slotNo <= w.row.lockedThrough,
      );
      for (const pin of pins) {
        await w.setPin(pin.slotNo, pin.pinned, userId);
        logged.push(pinEntry(userId, pin.slotNo, !pin.pinned, pin.pinned));
      }
      for (const p of writes) {
        const target = positionTarget(p.slotNo, p.role);
        await w.setPosition(p.slotNo, p.role, p.userId);
        logged.push({
          userId,
          scope: 'plan',
          kind: 'position',
          target,
          before: current.get(target) ?? null,
          after: p.userId,
        });
      }
      await w.log(logged, { action: 'restore', restoreToId: to });
    });
  }

  /**
   * Applies a generated plan (Docs/Specs/schedule-generate.md §2) as one group that can be undone (G13). Filling the
   * open positions is for any member and never touches a name (G9, G10, G12); regenerating is for the owner and may
   * replace names. Candidates made from an older plan are refused, so a name set meanwhile is never lost. Rules only
   * warn, so nothing here checks them.
   */
  applyPlan(id: number, userId: number, body: ApplyPlanRequest): Promise<ScheduleDetail> {
    return this.#write(id, userId, body.mode === 'fill' ? 'generate' : 'regenerate', async (w) => {
      if (String(await w.lastGroupId()) !== body.basedOn) {
        throw new ScheduleError(
          'conflict',
          'The plan changed since these candidates were made. Generate again.',
        );
      }
      const slots = planSlotsOf(w.row).length;
      const roster = new Set(w.members.map((m) => m.userId));
      const seen = new Set<string>();
      for (const p of body.positions) {
        const target = positionTarget(p.slotNo, p.role);
        if (p.slotNo > slots || !roster.has(p.userId) || seen.has(target)) {
          throw new ScheduleError('invalid', 'That plan does not fit this schedule');
        }
        seen.add(target);
      }
      const current = new Map(
        positionsOf(await w.currentPositions()).map((p) => [
          positionTarget(p.slotNo, p.role),
          p.userId,
        ]),
      );
      const logged: NewScheduleChange[] = [];
      for (const p of body.positions) {
        const target = positionTarget(p.slotNo, p.role);
        const before = current.get(target) ?? null;
        if (before === p.userId) continue;
        if (w.pins.includes(p.slotNo)) {
          throw new ScheduleError(
            'conflict',
            `Slot ${p.slotNo} was pinned after these plans were made. Generate again.`,
          );
        }
        if (body.mode === 'fill' && before !== null) {
          throw new ScheduleError(
            'conflict',
            'Someone signed up on a position this plan fills. Generate again.',
          );
        }
        await w.setPosition(p.slotNo, p.role, p.userId);
        logged.push({ userId, scope: 'plan', kind: 'position', target, before, after: p.userId });
      }
      await w.log(logged, { action: 'generate', candidate: body.candidate });
    });
  }

  /**
   * Applies a way to adjust (A14, Docs/Specs/schedule-replan.md §3): the browser worked it out with `suggestionsOf`;
   * this checks it fits and writes it as one `replan` group, undone like any plan change. Any member, while Live.
   */
  replan(id: number, userId: number, body: ReplanRequest): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'setPosition', async (w) => {
      if (w.row.status !== 'live') {
        throw new ScheduleError('invalid', 'Only a live schedule is re-planned');
      }
      if (String(await w.lastGroupId()) !== body.basedOn) {
        throw new ScheduleError(
          'conflict',
          'The plan changed since this was worked out. Look again.',
        );
      }
      const was = planSlotsOf(w.row);
      const locked = w.row.lockedThrough;
      const why = checkSlotPlan(body.slots, was, locked);
      if (why) throw new ScheduleError('invalid', why);
      const roster = new Set(w.members.map((m) => m.userId));
      const seen = new Set<string>();
      for (const p of body.positions) {
        const target = positionTarget(p.slotNo, p.role);
        if (
          p.slotNo > body.slots.length ||
          p.slotNo <= locked ||
          w.pins.includes(p.slotNo) ||
          (p.userId !== null && !roster.has(p.userId)) ||
          seen.has(target)
        ) {
          throw new ScheduleError('invalid', 'That way to adjust does not fit this schedule');
        }
        seen.add(target);
      }
      const before = slotPlanOf(w.row.slotPlan);
      await w.update({ slotPlan: body.slots });
      const logged: NewScheduleChange[] = [
        {
          userId,
          scope: 'plan',
          kind: 'slot_plan',
          target: 'slot_plan',
          before,
          after: body.slots,
        },
      ];
      // Names on slots the new plan drops are cleared, as a shorter race clears them.
      const lost = positionsOf(w.positions).filter((p) => p.slotNo > body.slots.length);
      if (lost.length > 0) await w.clearPositions({ afterSlot: body.slots.length });
      logged.push(...clearedEntries(lost, userId));
      const current = new Map(
        positionsOf(await w.currentPositions()).map((p) => [
          positionTarget(p.slotNo, p.role),
          p.userId,
        ]),
      );
      for (const p of body.positions) {
        const target = positionTarget(p.slotNo, p.role);
        const prior = current.get(target) ?? null;
        if (prior === p.userId) continue;
        await w.setPosition(p.slotNo, p.role, p.userId);
        logged.push({
          userId,
          scope: 'plan',
          kind: 'position',
          target,
          before: prior,
          after: p.userId,
        });
      }
      await w.log(logged, { action: 'replan', candidate: body.suggestion });
    });
  }

  /**
   * Sets, replaces or clears one position (SU1–SU3). Any member may set any position, for anyone on the roster. The
   * answer carries every position, so the caller also sees what others changed, and who was replaced (SU2).
   */
  setPosition(
    id: number,
    userId: number,
    slotNo: number,
    role: PositionRole,
    target: number | null,
  ): Promise<PositionAnswer> {
    return this.#run(() =>
      this.#locked(id, async (w) => {
        this.#check(w.row, w.members, userId, 'setPosition');
        if (slotNo > planSlotsOf(w.row).length) {
          throw new ScheduleError('invalid', `Slot ${slotNo} is not in this plan`);
        }
        if (slotNo <= w.row.lockedThrough) {
          throw new ScheduleError('conflict', `Slot ${slotNo} has already been driven`);
        }
        if (target !== null && !w.members.some((m) => m.userId === target)) {
          throw new ScheduleError('invalid', 'That driver is not on this schedule');
        }
        const before =
          w.positions.find((p) => p.slotNo === slotNo && p.role === role)?.userId ?? null;
        if (before === target) return { positions: positionsOf(w.positions), replaced: null };
        await w.setPosition(slotNo, role, target);
        await w.log([
          {
            userId,
            scope: 'plan',
            kind: 'position',
            target: positionTarget(slotNo, role),
            before,
            after: target,
          },
        ]);
        return {
          positions: positionsOf(await w.currentPositions()),
          replaced: before !== null && target !== null ? before : null,
        };
      }),
    );
  }

  /**
   * Sets one correction of the linked Race session's records (`sessionKey`), or removes it with null: back to what
   * telemetry recorded (Docs/Specs/schedule-corrections.md §2). Any member, until Completed. Each write is one change
   * group that can never be undone, and Restore, which writes positions only, never touches one.
   */
  correct(
    id: number,
    userId: number,
    sessionKey: string,
    c: ScheduleCorrectionKey,
    value: unknown,
    { onlyUnanswered = false }: { onlyUnanswered?: boolean } = {},
  ): Promise<void> {
    return this.#run(() =>
      this.#locked(id, async (w) => {
        this.#check(w.row, w.members, userId, 'setPosition');
        if (CORRECTION_TARGET_OF[c.field] !== c.target) {
          throw new ScheduleError('invalid', `A ${c.target} has no ${c.field} to correct`);
        }
        if (
          (c.field === 'driver' || c.field === 'spotter') &&
          value !== null &&
          !w.members.some((m) => m.userId === value)
        ) {
          throw new ScheduleError('invalid', 'That member is not on this schedule');
        }
        if (c.field === 'slot' && typeof value === 'number' && value > planSlotsOf(w.row).length) {
          throw new ScheduleError('invalid', `Slot ${value} is not in this plan`);
        }
        // A stop corrected while under way is keyed by a slightly different entry time from its record.
        const here =
          c.target === 'stop'
            ? (await w.stopCorrections(sessionKey)).filter((r) => sameStop(r.targetKey, c.key))
            : [];
        // Checked under the lock, so of two answers to one question only the first is taken.
        const answered = here.find((r) => r.field === 'repair' || r.field === 'kind');
        if (onlyUnanswered && answered) {
          const name = (await w.namesOf([answered.userId])).get(answered.userId ?? 0);
          throw new ScheduleError('conflict', `Already marked by ${name ?? 'someone'}.`);
        }
        const held = here
          .filter((r) => r.field === c.field)
          .sort((a, b) => b.at.getTime() - a.at.getTime());
        const targetKey = held[0]?.targetKey ?? c.key;
        const key = { sessionKey, target: c.target, targetKey, field: c.field };
        // Older rows for the same stop would come back once this one is removed.
        for (const stale of held.slice(1)) {
          await w.removeCorrection({ ...key, targetKey: stale.targetKey });
        }
        const before = (await w.correction(key))?.value ?? null;
        if (JSON.stringify(before) === JSON.stringify(value)) return;
        await (value === null
          ? w.removeCorrection(key)
          : w.setCorrection({ ...key, value, userId }));
        await w.log([
          {
            userId,
            scope: 'plan',
            kind: 'correction',
            target: correctionTarget(c),
            before,
            after: value,
          },
        ]);
      }),
    );
  }

  /**
   * Opts a member out of the fair share, or back in (F5, Docs/Specs/schedule-forecast.md §2): any member, until
   * Completed. Logged as a plan entry, undoable like a position.
   */
  setFairShareOptOut(
    id: number,
    userId: number,
    memberId: number,
    optOut: boolean,
  ): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'setPosition', async (w) => {
      const member = w.members.find((m) => m.userId === memberId);
      if (!member) throw new ScheduleError('invalid', 'That driver is not on this schedule');
      if (member.fairShareOptOut === optOut) return;
      await w.updateMember(memberId, { fairShareOptOut: optOut });
      await w.log([
        {
          userId,
          scope: 'plan',
          kind: 'fair_share',
          target: fairShareTarget(memberId),
          before: member.fairShareOptOut,
          after: optOut,
        },
      ]);
    });
  }

  /**
   * Pins or unpins a slot (A2, Docs/Specs/schedule-locks-pins.md §2): any member, until Completed, never a locked slot.
   * Logged as a plan entry, undone and restored like a position.
   */
  setPin(id: number, userId: number, slotNo: number, pinned: boolean): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'setPosition', async (w) => {
      if (slotNo > planSlotsOf(w.row).length) {
        throw new ScheduleError('invalid', `Slot ${slotNo} is not in this plan`);
      }
      if (slotNo <= w.row.lockedThrough) {
        throw new ScheduleError('conflict', `Slot ${slotNo} has already been driven`);
      }
      const was = w.pins.includes(slotNo);
      if (was === pinned) return;
      await w.setPin(slotNo, pinned, userId);
      await w.log([pinEntry(userId, slotNo, was, pinned)]);
    });
  }

  /** Changes the caller's own availability, preferences or alert lead time for this schedule (R3, R5, PF1). */
  updateMine(id: number, userId: number, patch: MySchedulePatch): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'editOwn', async (w) => {
      if (patch.availability) checkAvailability(w.row, patch.availability);
      const member = w.members.find((m) => m.userId === userId)!;
      const { fields, changes } = memberChanges(member, patch, new Date());
      if (Object.keys(fields).length === 0) return;
      await w.updateMember(userId, fields);
      await w.log(changes);
    });
  }

  /** Sets Draft, Signup open or Final (P9). */
  setStatus(id: number, userId: number, status: HandSetStatus): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'setStatus', async (w) => {
      if (w.row.status === status) return;
      await w.update({ status });
      await w.log([
        setup(userId, { kind: 'status', target: null, before: w.row.status, after: status }),
      ]);
    });
  }

  /** Where the schedule's alerts post (Docs/Specs/discord-schedule-alerts.md §2); null for nowhere. */
  setDiscordChannel(
    id: number,
    userId: number,
    destination: DiscordDestination | null,
  ): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'editSetup', async (w) => {
      const before = w.row.discordChannelId;
      const after = destination?.channelId ?? null;
      if (before === after) return;
      await w.update({ discordGuildId: destination?.guildId ?? null, discordChannelId: after });
      await w.log([setup(userId, { kind: 'discord', target: null, before, after })]);
    });
  }

  /** The owner's live sessions the schedule could link to now (Docs/Specs/schedule-session-link.md §1). */
  linkSessions(id: number, userId: number): Promise<ScheduleLinkChoice[]> {
    return this.#run(async () => {
      const bundle = await this.dao.detail(id);
      if (!bundle) throw new ScheduleError('not_found', 'No such schedule');
      this.#check(bundle.row, bundle.members, userId, 'link');
      return this.liveSessionsOf(userId);
    });
  }

  /**
   * Links the schedule to one of the owner's live sessions, or arms it for their next session on race day (L1, L3).
   * A link is never replaced (L4): it is made only from no link.
   */
  link(id: number, userId: number, body: ScheduleLinkRequest): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'link', async (w) => {
      if (w.row.linkState !== 'none') {
        throw new ScheduleError('conflict', 'The schedule is already linked. Unlink it first.');
      }
      if ('next' in body) {
        if (linkWindow(w.row) === null) {
          throw new ScheduleError('invalid', 'Set the start time and duration first');
        }
        await w.update({ linkState: 'armed' });
        await w.log([linkEntry(userId, w.row, { state: 'armed', sessionBase: null })]);
        return;
      }
      const live = await this.liveSessionsOf(userId);
      if (!live.some((c) => c.sessionBase === body.sessionBase)) {
        throw new ScheduleError('invalid', 'That is not one of your live sessions');
      }
      await w.update({ linkState: 'linked', sessionBase: body.sessionBase, linkedAt: new Date() });
      await w.log([linkEntry(userId, w.row, { state: 'linked', sessionBase: body.sessionBase })]);
    });
  }

  /** Cancels an armed link or unlinks (L3): never while Live or Completed, which the permission refuses. */
  unlink(id: number, userId: number): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'link', async (w) => {
      if (w.row.linkState === 'none') return;
      await w.update({ linkState: 'none', sessionBase: null, carIdx: null, linkedAt: null });
      await w.log([linkEntry(userId, w.row, { state: 'none', sessionBase: null })]);
    });
  }

  /**
   * Stores the highest slot that has started, which locks it and every slot before it (Docs/Specs/schedule-locks-pins.md
   * §1). The watcher finds it; not logged. Resolves whether it changed.
   */
  setLockedThrough(id: number, slotNo: number): Promise<boolean> {
    return this.#run(() =>
      this.#locked(id, async (w) => {
        if (w.row.lockedThrough === slotNo) return false;
        await w.update({ lockedThrough: slotNo });
        return true;
      }),
    );
  }

  /**
   * Records the plan state the off-plan watcher found (Docs/Specs/schedule-off-plan.md §3): the system's write, so no
   * one's permission is checked and the entry has no user. Resolves to the transition, or null when nothing changed.
   */
  setPlanState(
    id: number,
    state: 'on' | 'off',
  ): Promise<{ from: 'on' | 'off'; to: 'on' | 'off'; at: Date } | null> {
    return this.#run(() =>
      this.#locked(id, async (w) => {
        const from = w.row.planState as 'on' | 'off';
        if (from === state) return null;
        const at = new Date();
        await w.update({ planState: state, offPlanSince: state === 'off' ? at : null });
        await w.log([
          {
            userId: null,
            scope: 'plan',
            kind: 'plan_state',
            target: 'plan_state',
            before: from,
            after: state,
          },
        ]);
        return { from, to: state, at };
      }),
    );
  }

  /**
   * Binds an armed link to the owner's session (the binder, Docs/Specs/schedule-session-link.md §2). Logged as the
   * owner's, whose link it is. Anything but an armed link is left alone; resolves whether it bound.
   */
  bindLink(id: number, sessionBase: string): Promise<boolean> {
    return this.#run(() =>
      this.#locked(id, async (w) => {
        if (w.row.linkState !== 'armed') return false;
        await w.update({ linkState: 'linked', sessionBase, linkedAt: new Date() });
        await w.log([linkEntry(w.row.ownerId, w.row, { state: 'linked', sessionBase })]);
        return true;
      }),
    );
  }

  /** Stores the team's car once the binder finds it (L2). Not logged: it is found, not chosen. */
  setLinkCar(id: number, sessionBase: string, carIdx: number): Promise<boolean> {
    return this.#run(() =>
      this.#locked(id, async (w) => {
        if (w.row.linkState !== 'linked' || w.row.sessionBase !== sessionBase) return false;
        if (w.row.carIdx === carIdx) return false;
        await w.update({ carIdx });
        return true;
      }),
    );
  }

  /** Go Live (L5): the owner, before Live, and only once linked. */
  goLive(id: number, userId: number): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'goLive', async (w) => {
      if (w.row.linkState !== 'linked') {
        throw new ScheduleError('invalid', 'Link a session before going live');
      }
      await w.update({ status: 'live' });
      await w.log([
        setup(userId, { kind: 'status', target: null, before: w.row.status, after: 'live' }),
      ]);
    });
  }

  /** End race (L6): the owner, while Live, typing the schedule's name. It cannot be undone: Completed is read-only. */
  endRace(id: number, userId: number, name: string): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'endRace', async (w) => {
      if (name.trim() !== w.row.name) {
        throw new ScheduleError('invalid', 'Type the schedule’s name to end the race');
      }
      // The record of actuals freezes here (Docs/Specs/schedule-actuals.md §2).
      await w.update({ status: 'completed', raceEndedAt: new Date() });
      await w.log([
        setup(userId, { kind: 'status', target: null, before: w.row.status, after: 'completed' }),
      ]);
    });
  }

  /** The Live, linked schedules a user is on (L7): what race control lets them choose between. */
  liveSchedulesOf(userId: number): Promise<LiveScheduleRow[]> {
    return this.#run(() => this.dao.liveSchedulesOf(userId));
  }

  /**
   * Removes a driver (SU16), clearing their positions. Their availability and preferences go with their member row.
   * The owner cannot be removed; a removed driver can rejoin with the link.
   */
  removeMember(id: number, userId: number, memberId: number): Promise<ScheduleDetail> {
    return this.#write(id, userId, 'removeMember', async (w) => {
      if (memberId === w.row.ownerId) {
        throw new ScheduleError('invalid', 'The owner cannot be removed');
      }
      const member = w.members.find((m) => m.userId === memberId);
      if (!member) throw new ScheduleError('not_found', 'That driver is not on this schedule');
      // Their driven slots stay as the record (Docs/Specs/schedule-locks-pins.md §1).
      const held = positionsOf(w.positions).filter(
        (p) => p.userId === memberId && p.slotNo > w.row.lockedThrough,
      );
      if (held.length > 0) {
        await w.clearPositions({ userId: memberId, afterSlot: w.row.lockedThrough });
      }
      await w.removeMember(memberId);
      await w.log([
        ...clearedEntries(held, userId),
        setup(userId, {
          kind: 'member_removed',
          target: `user:${memberId}`,
          before: { colour: member.colour },
          after: null,
        }),
      ]);
    });
  }

  /**
   * A new Draft owned by the caller, with this schedule's settings, rules and thresholds (P11). Its roster is the
   * caller alone and it has its own link. A Completed schedule can be copied.
   */
  copy(id: number, userId: number): Promise<ScheduleDetail> {
    return this.#run(async () => {
      const source = await this.dao.detail(id);
      if (!source) throw new ScheduleError('not_found', 'No such schedule');
      this.#check(source.row, source.members, userId, 'copy');
      const { name, ...rest } = settingsOf(source.row);
      const copyId = await this.dao.create({
        ownerId: userId,
        inviteToken: this.newToken(),
        colour: pickColour([]),
        fields: {
          ...fieldsOf({ ...rest, name: copyName(name) }),
          ...(source.row.discordChannelId
            ? {
                discordGuildId: source.row.discordGuildId,
                discordChannelId: source.row.discordChannelId,
              }
            : {}),
        },
        changes: [
          setup(userId, { kind: 'created', target: null, before: null, after: null }),
          setup(userId, { kind: 'copied', target: null, before: null, after: { fromId: id } }),
        ],
      });
      return this.#detail(copyId, userId);
    });
  }

  /** Deletes the schedule for everyone (Z5). */
  remove(id: number, userId: number): Promise<void> {
    return this.#run(async () => {
      await this.dao.write(id, async (w) => {
        this.#check(w.row, w.members, userId, 'delete');
        await w.remove();
      });
      this.onChanged(id, null);
    });
  }

  /**
   * A page of the change log by change group, newest first (Docs/Specs/schedule-undo-live.md §2). `before` is the last
   * page's `next`; `after` asks for what is newer than the page's newest group. With more than `limit` newer groups,
   * the newest `limit` come back with `next` set, and the page starts its history again from them.
   */
  changes(
    id: number,
    userId: number,
    page: { before: bigint | null; after: bigint | null },
    limit: number,
  ): Promise<ScheduleChangePage> {
    return this.#run(async () => {
      const detail = await this.#detail(id, userId);
      // One extra group says whether another page follows.
      const { groups, entries, undoers, names } = await this.dao.groups(id, page, limit + 1);
      const shown = groups.slice(0, limit);
      const onTargets = await this.dao.entriesOnTargets(id, targetsOf(entries));
      const allNames = new Map([...names, ...onTargets.names]);
      const nameOf = (u: number | null) => (u === null ? null : (allNames.get(u) ?? 'Unknown'));
      const logged = onTargets.entries.map(toLogEntry);
      const links = overwrites(logged);
      const actor = this.#actor(
        detail.members.find((m) => m.owner)?.userId ?? -1,
        detail.members,
        userId,
      );
      const factsOf = (g: ScheduleChangeGroupRow): GroupFacts => {
        const own = entries.filter((e) => e.groupId === g.id);
        const verdict = undoCheck(
          toLogGroup(g),
          own.map(toLogEntry),
          logged.filter((e) => e.groupId > g.id),
          actor,
          detail.status,
          allNames,
          (slotNo) => slotNo <= detail.lockedThrough,
        );
        return {
          undo: verdict.ok ? verdict : { ok: false, reason: verdict.reason },
          overwrote: (links.overwrote.get(g.id) ?? []).map((o) => ({
            groupId: String(o.groupId),
            userId: o.userId,
          })),
          overwrittenBy: (links.overwrittenBy.get(g.id) ?? []).map((o) => ({
            groupId: String(o.groupId),
            by: nameOf(o.userId),
          })),
        };
      };
      return {
        groups: shown.map((g) =>
          toScheduleChangeGroup(
            g,
            entries.filter((e) => e.groupId === g.id),
            undoers.find((u) => u.id === g.undoneById) ?? null,
            names,
            factsOf(g),
          ),
        ),
        next: groups.length > limit ? String(shown[shown.length - 1].id) : null,
      };
    });
  }

  /**
   * Joins the user to the schedule the token opens (SU13), resolving to its id, with their saved driving preferences.
   * A member opening it again just gets the id. A Completed schedule takes nobody new (P17).
   */
  join(token: string, userId: number): Promise<{ id: number }> {
    return this.#run(() =>
      this.#lockedByToken(token, async (w) => {
        this.#check(w.row, w.members, userId, 'join');
        if (!w.members.some((m) => m.userId === userId)) {
          const colour = pickColour(w.members.map((m) => m.colour));
          // The saved driving preferences are copied once; later edits on either side stay apart (PF7).
          const saved = savedDrivingOf(await w.savedPreferences(userId));
          await w.addMember(
            userId,
            colour,
            saved ? { ...saved, preferencesSetAt: new Date() } : undefined,
          );
          await w.log([
            setup(userId, {
              kind: 'member_joined',
              target: `user:${userId}`,
              before: null,
              after: { colour },
            }),
          ]);
        }
        return { id: w.row.id };
      }),
    );
  }

  #actor(ownerId: number, members: readonly { userId: number }[], userId: number) {
    return {
      userId,
      ...actorOf(
        ownerId,
        members.map((m) => m.userId),
        userId,
      ),
    };
  }

  /**
   * Changes settings within a write and answers the log entries: one per changed field, then one per name cleared on
   * the slots a shorter race removes.
   */
  async #applySettings(
    w: ScheduleWriter,
    userId: number,
    patch: ScheduleSettingsPatch,
  ): Promise<NewScheduleChange[]> {
    const before = settingsOf(w.row);
    const { changed, changes } = diffSettings(before, patch);
    if (changes.length === 0) return [];
    // Moving the start or the slots would re-time slots already driven (Docs/Specs/schedule-locks-pins.md §1).
    if (
      w.row.lockedThrough > 0 &&
      ('startsAt' in changed || 'durationMin' in changed || 'stintMin' in changed)
    ) {
      throw new ScheduleError(
        'invalid',
        'Slots have been driven, so the start, duration and stint length can no longer change',
      );
    }
    await w.update(fieldsOf(changed));
    // A re-timed plan keeps its own slots whatever else changes (Docs/Specs/schedule-replan.md §1).
    const slotCount = slotsOf({
      ...before,
      ...changed,
      slotPlan: slotPlanOf(w.row.slotPlan),
    }).length;
    const lost = positionsOf(w.positions).filter((p) => p.slotNo > slotCount);
    if (lost.length > 0) await w.clearPositions({ afterSlot: slotCount });
    return [
      ...changes.map((c) => setup(userId, { kind: 'setting', ...c })),
      ...clearedEntries(lost, userId),
    ];
  }

  /**
   * Writes a group's old values back and answers the entries that record it. Settings go first, so a race grown back
   * has its slots before the names on them return; then the status, the positions, and members' own settings.
   */
  async #revert(
    w: ScheduleWriter,
    userId: number,
    entries: readonly ScheduleChangeRow[],
  ): Promise<NewScheduleChange[]> {
    const reversed = [...entries].reverse();
    const logged: NewScheduleChange[] = [];

    const settings: Record<string, unknown> = {};
    for (const e of reversed) if (e.kind === 'setting' && e.target) settings[e.target] = e.before;
    if (Object.keys(settings).length > 0) {
      logged.push(...(await this.#applySettings(w, userId, settings as ScheduleSettingsPatch)));
    }

    const status = reversed.find((e) => e.kind === 'status');
    if (status) {
      const back = status.before as HandSetStatus;
      if (!HAND_SET_STATUSES.includes(back) || w.row.status === 'live') {
        throw new ScheduleError('invalid', 'A live schedule changes status only with End race');
      }
      if (back !== w.row.status) {
        await w.update({ status: back });
        logged.push(
          setup(userId, { kind: 'status', target: null, before: w.row.status, after: back }),
        );
      }
    }

    // A re-plan undone puts the old slots back first, so the positions it changed fit them
    // (Docs/Specs/schedule-replan.md §3).
    let slotPlan = slotPlanOf(w.row.slotPlan);
    const retimed = reversed.find((e) => e.kind === 'slot_plan');
    if (retimed) {
      const back = slotPlanOf(retimed.before);
      const backSlots = slotsOf({ ...settingsOf(w.row), slotPlan: back });
      const driven = w.row.lockedThrough;
      const now = planSlotsOf(w.row);
      for (let n = 1; n < driven; n++) {
        const a = backSlots[n - 1];
        const b = now[n - 1];
        if (!a || !b || a.startMin !== b.startMin || a.endMin !== b.endMin) {
          throw new ScheduleError('conflict', 'Slots have been driven since, so their times stay');
        }
      }
      await w.update({ slotPlan: back });
      logged.push({
        userId,
        scope: 'plan',
        kind: 'slot_plan',
        target: 'slot_plan',
        before: slotPlan,
        after: back,
      });
      slotPlan = back;
    }
    const slotCount = slotsOf({ ...settingsOf(w.row), ...settings, slotPlan }).length;
    const roster = w.members.map((m) => m.userId);
    const holders = new Map<string, number | null>(
      positionsOf(await w.currentPositions()).map((p) => [
        positionTarget(p.slotNo, p.role),
        p.userId,
      ]),
    );
    // Pins (Docs/Specs/schedule-locks-pins.md §2).
    let pins = [...w.pins];
    for (const e of reversed) {
      if (e.kind !== 'pin') continue;
      const slotNo = slotOfTarget(e.target);
      const back = e.before === true;
      if (slotNo === null || slotNo > slotCount || pins.includes(slotNo) === back) continue;
      await w.setPin(slotNo, back, userId);
      pins = back ? [...pins, slotNo] : pins.filter((n) => n !== slotNo);
      logged.push(pinEntry(userId, slotNo, !back, back));
    }

    for (const e of reversed) {
      const position = e.kind === 'position' ? parsePositionTarget(e.target) : null;
      if (!position || position.slotNo > slotCount) continue;
      const back = typeof e.before === 'number' && roster.includes(e.before) ? e.before : null;
      const now = holders.get(e.target!) ?? null;
      if (back === now) continue;
      await w.setPosition(position.slotNo, position.role, back);
      holders.set(e.target!, back);
      logged.push({
        userId,
        scope: 'plan',
        kind: 'position',
        target: e.target,
        before: now,
        after: back,
      });
    }

    for (const e of reversed) {
      if (e.kind !== 'availability' && e.kind !== 'preferences' && e.kind !== 'alert_lead')
        continue;
      const memberId = Number(e.target?.replace('user:', ''));
      const member = w.members.find((m) => m.userId === memberId);
      if (!member) continue;
      const fields: MemberFields = {};
      let now: unknown;
      if (e.kind === 'availability') {
        now = availabilityOf(member.availability);
        fields.availability = availabilityOf(e.before);
      } else if (e.kind === 'preferences') {
        now = drivingOf(member);
        Object.assign(fields, e.before as unknown as DrivingPreferences);
      } else {
        now = member.alertLeadMin;
        fields.alertLeadMin = e.before as number;
      }
      await w.updateMember(memberId, fields);
      logged.push({
        userId,
        scope: 'member',
        kind: e.kind,
        target: e.target,
        before: now,
        after: e.before,
      });
    }

    // Fair-share opt-outs are the plan's, not the member's own settings (Docs/Specs/schedule-forecast.md §2).
    for (const e of reversed) {
      if (e.kind !== 'fair_share') continue;
      const memberId = parseFairShareTarget(e.target);
      const member = w.members.find((m) => m.userId === memberId);
      if (!member) continue;
      await w.updateMember(member.userId, { fairShareOptOut: e.before as boolean });
      logged.push({
        userId,
        scope: 'plan',
        kind: 'fair_share',
        target: e.target,
        before: member.fairShareOptOut,
        after: e.before,
      });
    }
    return logged;
  }

  #check(
    row: { ownerId: number; status: string },
    members: readonly { userId: number }[],
    userId: number,
    action: ScheduleAction,
  ): void {
    check(
      actorOf(
        row.ownerId,
        members.map((m) => m.userId),
        userId,
      ),
      action,
      row.status as ScheduleDetail['status'],
    );
  }

  /** A write under the schedule's lock, checked first, answering the schedule as it is afterwards. */
  /** A write under the schedule's lock that tells `onChanged` once it commits, if it logged a change group. */
  async #locked<T>(id: number, fn: (w: ScheduleWriter) => Promise<T>): Promise<T> {
    const seen: { last: bigint | null } = { last: null };
    const result = await this.dao.write(id, (w) => fn(tracking(w, seen)));
    if (seen.last !== null) this.onChanged(id, String(seen.last));
    return result;
  }

  /** As #locked, finding the schedule by its invite token. */
  async #lockedByToken<T>(token: string, fn: (w: ScheduleWriter) => Promise<T>): Promise<T> {
    const seen: { last: bigint | null; id?: number } = { last: null };
    const result = await this.dao.writeByToken(token, (w) => {
      seen.id = w.row.id;
      return fn(tracking(w, seen));
    });
    if (seen.last !== null && seen.id !== undefined) this.onChanged(seen.id, String(seen.last));
    return result;
  }

  #write(
    id: number,
    userId: number,
    action: ScheduleAction,
    fn: (w: ScheduleWriter) => Promise<void>,
  ): Promise<ScheduleDetail> {
    return this.#run(async () => {
      await this.#locked(id, async (w) => {
        this.#check(w.row, w.members, userId, action);
        await fn(w);
      });
      return this.#detail(id, userId);
    });
  }

  async #detail(id: number, userId: number): Promise<ScheduleDetail> {
    const bundle = await this.dao.detail(id);
    if (!bundle) throw new ScheduleError('not_found', 'No such schedule');
    this.#check(bundle.row, bundle.members, userId, 'view');
    return toScheduleDetail(bundle, userId);
  }

  async #run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw toScheduleError(err);
    }
  }
}
