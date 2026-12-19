import {
  missingSettings,
  slotsOf,
  type ScheduleChange,
  type ScheduleChangeKind,
  type ScheduleChangeScope,
  type ScheduleDetail,
  type ScheduleLastEdit,
  type ScheduleListItem,
  type ScheduleMember,
  type ScheduleStatus,
} from '@iracing-engineer/types';
import type { ScheduleBundle, ScheduleChangeRow } from '../dao/schedules.dao.js';
import { actorOf, canFlags } from '../utils/schedule-access.utils.js';
import { settingsOf } from '../utils/schedule-settings.utils.js';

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
  const slotCount = slotsOf(row).length;
  return {
    id: row.id,
    name: row.name,
    event: row.event,
    status: row.status as ScheduleStatus,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    durationMin: row.durationMin,
    stintMin: row.stintMin,
    slotCount,
    // A driver and a spotter position per slot; sub-project 2 subtracts the names set.
    openPositions: 2 * slotCount,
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
    members: membersOf(b),
    invitePath: invitePathOf(b.row.inviteToken),
    can: canFlags(actorIn(b, userId), status),
    lastEdit: lastEditOf(b),
  };
}

// The id is a bigint, which JSON cannot carry: it travels as a string.
export function toScheduleChange(
  row: ScheduleChangeRow,
  names: ReadonlyMap<number, string>,
): ScheduleChange {
  return {
    id: String(row.id),
    at: row.at.toISOString(),
    by: row.userId === null ? null : (names.get(row.userId) ?? UNKNOWN),
    scope: row.scope as ScheduleChangeScope,
    kind: row.kind as ScheduleChangeKind,
    target: row.target,
    before: row.before ?? null,
    after: row.after ?? null,
  };
}
