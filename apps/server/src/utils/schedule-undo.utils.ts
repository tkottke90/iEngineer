import {
  parseCorrectionTarget,
  type CorrectionTarget,
  type PositionRole,
  type ScheduleChangeKind,
  type ScheduleChangeScope,
  type SchedulePosition,
  type ScheduleStatus,
} from '@iracing-engineer/types';
import type { ScheduleErrorCode } from '../errors/schedule-error.js';
import type { ScheduleActor } from './schedule-access.utils.js';

// The rules of change groups, undo and restore (Docs/Specs/schedule-undo-live.md §1): pure, so the service applies
// them inside its locked writes and the history works out the same answers for its pages.

/** A change log entry as the rules need it. `userId` is its group's: everything one write logged shares it. */
export interface LogEntry {
  id: bigint;
  groupId: bigint;
  userId: number | null;
  scope: ScheduleChangeScope;
  kind: ScheduleChangeKind;
  target: string | null;
  before: unknown;
  after: unknown;
}

export interface LogGroup {
  id: bigint;
  userId: number | null;
  scope: ScheduleChangeScope;
  undoneById: bigint | null;
}

export type UndoVerdict = { ok: true } | { ok: false; code: ScheduleErrorCode; reason: string };

/** A group's scope is the widest of its entries': setup if any, else member, else plan. It decides who may undo it. */
export function groupScope(
  entries: readonly { scope: ScheduleChangeScope }[],
): ScheduleChangeScope {
  if (entries.some((e) => e.scope === 'setup')) return 'setup';
  if (entries.some((e) => e.scope === 'member')) return 'member';
  return 'plan';
}

const NEVER_UNDONE: readonly ScheduleChangeKind[] = [
  'created',
  'copied',
  'member_joined',
  'member_removed',
  'link',
  // The alert channel is changed by choosing again (Docs/Specs/discord-schedule-alerts.md §2).
  'discord',
  // Corrections change only by correcting again (Docs/Specs/schedule-corrections.md §2).
  'correction',
  // The plan state follows the plan: undoing a plan change moves it (Docs/Specs/schedule-off-plan.md §3).
  'plan_state',
];

/** Whether a group could ever be undone: joining, removing, creating and copying cannot. */
export function isUndoable(entries: readonly { kind: ScheduleChangeKind }[]): boolean {
  return entries.length > 0 && entries.every((e) => !NEVER_UNDONE.includes(e.kind));
}

const SETTING_NAMES: Record<string, string> = {
  name: 'the name',
  event: 'the event',
  startsAt: 'the start',
  durationMin: 'the duration',
  stintMin: 'the stint length',
  lapTimeMs: 'the planned lap time',
  maxStintsInRow: 'max stints in a row',
  minRestMin: 'min rest between turns',
  minStints: 'min stints per driver',
  offPlanMin: 'the off-plan threshold',
  repairThresholdS: 'the repair threshold',
  repairAlerts: 'repair alerts',
};

/**
 * A fair-share opt-out's target, `fair_share:7`: its own, not the member's `user:7`, so the member's own settings and
 * the plan's opt-out never block each other's undo.
 */
export const fairShareTarget = (userId: number) => `fair_share:${userId}`;

/** A fair-share target read back; null for any other target. */
export function parseFairShareTarget(target: string | null): number | null {
  const match = /^fair_share:(\d+)$/.exec(target ?? '');
  return match ? Number(match[1]) : null;
}

/** A pin's change log target, `slot:7:pin`. */
export const pinTarget = (slotNo: number) => `slot:${slotNo}:pin`;

/** The slot a position or pin target is on; null for any other target. */
export function slotOfTarget(target: string | null): number | null {
  const match = /^slot:(\d+):(driver|spotter|pin)$/.exec(target ?? '');
  return match ? Number(match[1]) : null;
}

/** A position target, `slot:7:driver`, read back; null for any other target. */
export function parsePositionTarget(
  target: string | null,
): { slotNo: number; role: PositionRole } | null {
  const match = /^slot:(\d+):(driver|spotter)$/.exec(target ?? '');
  return match ? { slotNo: Number(match[1]), role: match[2] as PositionRole } : null;
}

const CORRECTED_NOUN: Record<CorrectionTarget, string> = {
  stint: 'stint',
  period: 'the period from stint',
  stop: 'the stop at',
};

/** `stint 7's driver`, `the period from stint 7's spotter`, `the stop at <entry time>'s kind`. */
function correctionPhrase(target: string | null): string {
  const c = parseCorrectionTarget(target);
  return c ? `${CORRECTED_NOUN[c.target]} ${c.key}'s ${c.field}` : 'the race record';
}

/** What an entry changed, as a noun for a sentence: `slot 7's driver`, `the stint length`. */
export function targetPhrase(entry: Pick<LogEntry, 'kind' | 'target'>): string {
  const position = parsePositionTarget(entry.target);
  if (position) return `slot ${position.slotNo}'s ${position.role}`;
  switch (entry.kind) {
    case 'setting':
      return SETTING_NAMES[entry.target ?? ''] ?? 'a setting';
    case 'status':
      return 'the status';
    case 'availability':
      return 'their availability';
    case 'preferences':
      return 'their preferences';
    case 'alert_lead':
      return 'their alert lead time';
    case 'link':
      return 'the session link';
    case 'correction':
      return correctionPhrase(entry.target);
    case 'fair_share':
      return 'the fair-share opt-out';
    case 'plan_state':
      return 'the plan state';
    case 'pin':
      return `slot ${slotOfTarget(entry.target) ?? '?'}'s pin`;
    case 'slot_plan':
      return 'the slot times';
    default:
      return 'the schedule';
  }
}

/**
 * Whether `actor` may undo `group` now (spec §1, Undo), checked in the spec's order. `later` holds the entries on the
 * group's targets written after it; the newest one names the change that blocks it. `isDriven` says whether a slot
 * has been driven, which nothing can be before sub-project 4.
 */
export function undoCheck(
  group: LogGroup,
  entries: readonly LogEntry[],
  later: readonly LogEntry[],
  actor: ScheduleActor & { userId: number },
  status: ScheduleStatus,
  names: ReadonlyMap<number, string>,
  isDriven: (slotNo: number) => boolean = () => false,
): UndoVerdict {
  if (status === 'completed') {
    return {
      ok: false,
      code: 'read_only',
      reason: 'This schedule is completed, so nothing in it can change',
    };
  }
  if (!isUndoable(entries)) {
    return {
      ok: false,
      code: 'invalid',
      reason: 'Joining, removing, creating and copying cannot be undone',
    };
  }
  if (group.undoneById !== null) {
    return { ok: false, code: 'conflict', reason: 'This change has already been undone' };
  }
  if (!actor.member) return { ok: false, code: 'not_found', reason: 'No such schedule' };
  if (group.scope === 'setup' && !actor.owner) {
    return { ok: false, code: 'forbidden', reason: 'Only the owner can undo setup changes' };
  }
  if (group.scope === 'member' && group.userId !== actor.userId) {
    return {
      ok: false,
      code: 'forbidden',
      reason: 'Only the member who made this change can undo it',
    };
  }
  const targets = new Set(entries.map((e) => e.target));
  const blocking = later
    .filter((e) => e.groupId > group.id && targets.has(e.target))
    .reduce<LogEntry | null>(
      (newest, e) => (newest === null || e.id > newest.id ? e : newest),
      null,
    );
  if (blocking) {
    const who = blocking.userId === null ? 'Someone' : (names.get(blocking.userId) ?? 'Someone');
    return {
      ok: false,
      code: 'conflict',
      reason: `${who} changed ${targetPhrase(blocking)} after this. Undo that first.`,
    };
  }
  const driven = entries
    .map((e) => slotOfTarget(e.target))
    .find((slot) => slot !== null && isDriven(slot));
  if (driven !== undefined) {
    return { ok: false, code: 'conflict', reason: `Slot ${driven} has already been driven` };
  }
  return { ok: true };
}

/** Who replaced whose values (S5), from every entry on some targets, in any order. */
export interface Overwrites {
  /** Per group: the groups by other people whose values it replaced. */
  overwrote: Map<bigint, { groupId: bigint; userId: number | null }[]>;
  /** Per group: the groups by other people that replaced its values. */
  overwrittenBy: Map<bigint, { groupId: bigint; userId: number | null }[]>;
}

/**
 * Group H overwrote group G when one of H's entries changed a target whose previous entry was G's, and H's author is
 * not G's. Undos and restores count: they replace values like any write.
 */
export function overwrites(entries: readonly LogEntry[]): Overwrites {
  const overwrote = new Map<bigint, { groupId: bigint; userId: number | null }[]>();
  const overwrittenBy = new Map<bigint, { groupId: bigint; userId: number | null }[]>();
  const add = (
    map: typeof overwrote,
    key: bigint,
    value: { groupId: bigint; userId: number | null },
  ) => {
    const list = map.get(key) ?? [];
    if (!list.some((x) => x.groupId === value.groupId)) list.push(value);
    map.set(key, list);
  };
  const previous = new Map<string | null, LogEntry>();
  for (const entry of [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const before = previous.get(entry.target);
    previous.set(entry.target, entry);
    if (!before || before.groupId === entry.groupId || before.userId === entry.userId) continue;
    add(overwrote, entry.groupId, { groupId: before.groupId, userId: before.userId });
    add(overwrittenBy, before.groupId, { groupId: entry.groupId, userId: entry.userId });
  }
  return { overwrote, overwrittenBy };
}

/** One position write a restore makes: a member, or null to clear it. */
export type PositionWrite = { slotNo: number; role: PositionRole; userId: number | null };

/**
 * The writes that put the positions back to how they were right after a point (spec §1, Restore). `later` holds the
 * position entries written after the point: the first on each target has the value at the point as its `before`.
 * Slots that no longer exist are skipped, and a name no longer on the roster becomes open.
 */
export function restorePositions(
  current: readonly SchedulePosition[],
  later: readonly LogEntry[],
  slotCount: number,
  roster: readonly number[],
  isDriven: (slotNo: number) => boolean = () => false,
): PositionWrite[] {
  const atPoint = new Map<string, unknown>();
  for (const entry of [...later].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (entry.kind !== 'position' || entry.target === null || atPoint.has(entry.target)) continue;
    atPoint.set(entry.target, entry.before);
  }
  const writes: PositionWrite[] = [];
  for (const [target, value] of atPoint) {
    const position = parsePositionTarget(target);
    if (!position || position.slotNo > slotCount || isDriven(position.slotNo)) continue;
    const wanted = typeof value === 'number' && roster.includes(value) ? value : null;
    const now =
      current.find((p) => p.slotNo === position.slotNo && p.role === position.role)?.userId ?? null;
    if (wanted !== now) writes.push({ ...position, userId: wanted });
  }
  return writes.sort((a, b) => a.slotNo - b.slotNo || a.role.localeCompare(b.role));
}

/**
 * The pin writes that put the pins back to what they were at a group (S3): the earliest pin entry after it on each slot
 * gives the slot's value then. Locked slots and slots beyond the plan are left as they are.
 */
export function restorePins(
  current: readonly number[],
  later: readonly LogEntry[],
  slotCount: number,
  isDriven: (slotNo: number) => boolean = () => false,
): { slotNo: number; pinned: boolean }[] {
  const atPoint = new Map<number, boolean>();
  for (const entry of [...later].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (entry.kind !== 'pin') continue;
    const slotNo = slotOfTarget(entry.target);
    if (slotNo === null || atPoint.has(slotNo)) continue;
    atPoint.set(slotNo, entry.before === true);
  }
  const writes: { slotNo: number; pinned: boolean }[] = [];
  for (const [slotNo, pinned] of atPoint) {
    if (slotNo > slotCount || isDriven(slotNo)) continue;
    if (current.includes(slotNo) !== pinned) writes.push({ slotNo, pinned });
  }
  return writes.sort((a, b) => a.slotNo - b.slotNo);
}
