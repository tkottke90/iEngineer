import {
  checkPlan,
  missingSettings,
  type PlanInput,
  type PositionRole,
  type ScheduleChange,
  type CandidateKind,
  type SuggestionKind,
  type ScheduleChangeAction,
  type ScheduleChangeGroup,
  type ScheduleChangeKind,
  type ScheduleChangeScope,
  type ScheduleDetail,
  type ScheduleDetailMember,
  type ScheduleLastEdit,
  type ScheduleLink,
  type ScheduleLinkState,
  type ScheduleListItem,
  type ScheduleMember,
  type SchedulePosition,
  type ScheduleStatus,
  type ScheduleUndoState,
} from '@iracing-engineer/types';
import type {
  ScheduleBundle,
  ScheduleChangeGroupRow,
  ScheduleChangeRow,
  SchedulePositionRow,
} from '../dao/schedules.dao.js';
import { actorOf, canFlags } from '../utils/schedule-access.utils.js';
import { linkWindow } from '../utils/schedule-link.utils.js';
import { settingsOf, slotPlanOf } from '../utils/schedule-settings.utils.js';
import { availabilityOf, drivingOf } from '../utils/schedule-signup.utils.js';

const UNKNOWN = 'Unknown';

export const invitePathOf = (token: string): string => `/schedule/join/${token}`;

function membersOf(b: ScheduleBundle): ScheduleMember[] {
  return b.members.map((m) => ({
    userId: m.userId,
    name: b.names.get(m.userId) ?? UNKNOWN,
    colour: m.colour,
    owner: m.userId === b.row.ownerId,
    joinedAt: m.joinedAt.toISOString(),
  }));
}

function detailMembersOf(b: ScheduleBundle): ScheduleDetailMember[] {
  return membersOf(b).map((m, i) => {
    const row = b.members[i];
    return {
      ...m,
      ...drivingOf(row),
      availability: availabilityOf(row.availability),
      availabilitySet: row.availabilitySetAt !== null,
      preferencesSet: row.preferencesSetAt !== null,
      alertLeadMin: row.alertLeadMin,
      fairShareOptOut: row.fairShareOptOut,
    };
  });
}

export function positionsOf(rows: readonly SchedulePositionRow[]): SchedulePosition[] {
  return rows
    .map((p) => ({ slotNo: p.slotNo, role: p.role as PositionRole, userId: p.userId }))
    .sort((a, b) => a.slotNo - b.slotNo || a.role.localeCompare(b.role));
}

/** What `checkPlan` needs from a schedule. */
export function planInputOf(b: ScheduleBundle): PlanInput {
  return {
    settings: { ...settingsOf(b.row), slotPlan: slotPlanOf(b.row.slotPlan) },
    members: detailMembersOf(b),
    positions: positionsOf(b.positions),
  };
}

function lastEditOf(b: ScheduleBundle): ScheduleLastEdit {
  if (!b.last) return { by: null, at: b.row.updatedAt.toISOString() };
  const by = b.last.userId === null ? null : (b.names.get(b.last.userId) ?? UNKNOWN);
  return { by, at: b.last.at.toISOString() };
}

const actorIn = (b: ScheduleBundle, userId: number) =>
  actorOf(
    b.row.ownerId,
    b.members.map((m) => m.userId),
    userId,
  );

export function toScheduleListItem(b: ScheduleBundle, userId: number): ScheduleListItem {
  const { row } = b;
  const check = checkPlan(planInputOf(b));
  return {
    id: row.id,
    name: row.name,
    event: row.event,
    status: row.status as ScheduleStatus,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    durationMin: row.durationMin,
    stintMin: row.stintMin,
    slotCount: check.slots.length,
    openPositions: check.openPositions,
    warnings: check.warnings.length,
    missing: missingSettings(row),
    roster: membersOf(b),
    owner: { userId: row.ownerId, name: b.names.get(row.ownerId) ?? UNKNOWN },
    isOwner: row.ownerId === userId,
    lastEdit: lastEditOf(b),
  };
}

export function toScheduleDetail(b: ScheduleBundle, userId: number): ScheduleDetail {
  const status = b.row.status as ScheduleStatus;
  return {
    ...settingsOf(b.row),
    id: b.row.id,
    status,
    you: userId,
    members: detailMembersOf(b),
    positions: positionsOf(b.positions),
    lockedThrough: b.row.lockedThrough,
    pins: b.pins,
    slotPlan: slotPlanOf(b.row.slotPlan),
    invitePath: invitePathOf(b.row.inviteToken),
    can: canFlags(actorIn(b, userId), status),
    lastEdit: lastEditOf(b),
    // Ids are bigints, which JSON cannot carry: they travel as strings. "0" is a schedule with no log yet.
    lastGroupId: String(b.last?.id ?? 0n),
    link: linkOf(b),
  };
}

/** The session link as the page shows it (Docs/Specs/schedule-session-link.md §2). */
export function linkOf(b: Pick<ScheduleBundle, 'row' | 'linkInfo'>): ScheduleLink {
  const { row } = b;
  const state = row.linkState as ScheduleLinkState;
  const window = state === 'armed' ? linkWindow(row) : null;
  const info = b.linkInfo ?? null;
  return {
    state,
    sessionBase: row.sessionBase,
    carIdx: row.carIdx,
    car: info?.car ? { number: info.car.carNumber, team: info.car.teamName } : null,
    session: info?.session
      ? {
          key: info.session.sessionKey,
          track: info.session.trackName,
          type: info.session.sessionType,
          running: info.session.endedAt === null,
        }
      : null,
    window: window && { from: window.from.toISOString(), to: window.to.toISOString() },
  };
}

export function toScheduleChange(row: ScheduleChangeRow): ScheduleChange {
  return {
    scope: row.scope as ScheduleChangeScope,
    kind: row.kind as ScheduleChangeKind,
    target: row.target,
    before: row.before ?? null,
    after: row.after ?? null,
  };
}

const nameOf = (userId: number | null, names: ReadonlyMap<number, string>) =>
  userId === null ? null : (names.get(userId) ?? UNKNOWN);

/** What the history needs to know about who may undo a group, and what it replaced (filled in by undo's rules). */
export interface GroupFacts {
  undo: ScheduleUndoState;
  overwrote: ScheduleChangeGroup['overwrote'];
  overwrittenBy: ScheduleChangeGroup['overwrittenBy'];
}

/** One change group for the history, with its entries in the order they were written. */
export function toScheduleChangeGroup(
  group: ScheduleChangeGroupRow,
  entries: readonly ScheduleChangeRow[],
  undoer: ScheduleChangeGroupRow | null,
  names: ReadonlyMap<number, string>,
  facts: GroupFacts,
): ScheduleChangeGroup {
  return {
    id: String(group.id),
    at: group.at.toISOString(),
    by: nameOf(group.userId, names),
    byUserId: group.userId,
    scope: group.scope as ScheduleChangeScope,
    action: group.action as ScheduleChangeAction,
    reverts: group.revertsId === null ? null : String(group.revertsId),
    restoreTo: group.restoreToId === null ? null : String(group.restoreToId),
    candidate: group.candidate as CandidateKind | SuggestionKind | null,
    undoneBy: undoer ? { groupId: String(undoer.id), by: nameOf(undoer.userId, names) } : null,
    entries: entries.map(toScheduleChange),
    ...facts,
  };
}
