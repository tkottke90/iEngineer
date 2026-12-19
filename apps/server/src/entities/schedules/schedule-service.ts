import { randomBytes } from 'node:crypto';
import {
  slotsOf,
  type HandSetStatus,
  type MySchedulePatch,
  type PositionAnswer,
  type PositionRole,
  type ScheduleChangePage,
  type ScheduleDetail,
  type ScheduleListItem,
  type ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import type { NewScheduleChange, SchedulesDao, ScheduleWriter } from '../../dao/schedules.dao.js';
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
  settingsOf,
} from '../../utils/schedule-settings.utils.js';
import {
  checkAvailability,
  clearedEntries,
  memberChanges,
  positionTarget,
  savedDrivingOf,
} from '../../utils/schedule-signup.utils.js';

export const newInviteToken = (): string => randomBytes(16).toString('base64url');

// Undo arrives with its rules in the next step of sub-project 2b; until then no group offers it.
const NOT_YET: GroupFacts = {
  undo: { ok: false, reason: 'Undo is not available yet' },
  overwrote: [],
  overwrittenBy: [],
};

type Dao = Pick<
  SchedulesDao,
  'create' | 'write' | 'writeByToken' | 'detail' | 'listFor' | 'groups'
>;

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
      const before = settingsOf(w.row);
      const { changed, changes } = diffSettings(before, patch);
      if (changes.length === 0) return;
      await w.update(fieldsOf(changed));
      const slotCount = slotsOf({ ...before, ...changed }).length;
      const lost = positionsOf(w.positions).filter((p) => p.slotNo > slotCount);
      if (lost.length > 0) await w.clearPositions({ afterSlot: slotCount });
      await w.log([
        ...changes.map((c) => setup(userId, { kind: 'setting', ...c })),
        ...clearedEntries(lost, userId),
      ]);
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
      this.dao.write(id, async (w) => {
        this.#check(w.row, w.members, userId, 'setPosition');
        if (slotNo > slotsOf(w.row).length) {
          throw new ScheduleError('invalid', `Slot ${slotNo} is not in this plan`);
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
      const held = positionsOf(w.positions).filter((p) => p.userId === memberId);
      if (held.length > 0) await w.clearPositions({ userId: memberId });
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
        fields: fieldsOf({ ...rest, name: copyName(name) }),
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
    return this.#run(() =>
      this.dao.write(id, async (w) => {
        this.#check(w.row, w.members, userId, 'delete');
        await w.remove();
      }),
    );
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
      await this.#detail(id, userId);
      // One extra group says whether another page follows.
      const { groups, entries, undoers, names } = await this.dao.groups(id, page, limit + 1);
      const shown = groups.slice(0, limit);
      return {
        groups: shown.map((g) =>
          toScheduleChangeGroup(
            g,
            entries.filter((e) => e.groupId === g.id),
            undoers.find((u) => u.id === g.undoneById) ?? null,
            names,
            NOT_YET,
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
      this.dao.writeByToken(token, async (w) => {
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
  #write(
    id: number,
    userId: number,
    action: ScheduleAction,
    fn: (w: ScheduleWriter) => Promise<void>,
  ): Promise<ScheduleDetail> {
    return this.#run(async () => {
      await this.dao.write(id, async (w) => {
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
