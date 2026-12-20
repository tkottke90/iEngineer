import type { ScheduleCan, ScheduleStatus } from '@iracing-engineer/types';
import { ScheduleError } from '../errors/schedule-error.js';

/** Who the caller is to one schedule. The owner is always a member. */
export interface ScheduleActor {
  member: boolean;
  owner: boolean;
}

export type ScheduleAction =
  | 'view'
  | 'editSetup'
  | 'setStatus'
  | 'removeMember'
  | 'copy'
  | 'delete'
  | 'join'
  | 'setPosition'
  | 'editOwn'
  | 'generate'
  | 'regenerate'
  | 'link'
  | 'goLive'
  | 'endRace';

/** The actor a user is, from the schedule's owner and members. */
export function actorOf(
  ownerId: number,
  memberIds: readonly number[],
  userId: number,
): ScheduleActor {
  return { member: memberIds.includes(userId), owner: ownerId === userId };
}

/**
 * Why `actor` may not do `action` on a schedule in `status` (Z4, P9, P17), or null when they may. This is the only
 * permission check: later sub-projects add their actions here.
 */
export function refusal(
  actor: ScheduleActor,
  action: ScheduleAction,
  status: ScheduleStatus,
): ScheduleError | null {
  const completed = status === 'completed';
  if (action === 'join') {
    return completed && !actor.member
      ? new ScheduleError('read_only', 'This race has finished, so nobody new can join')
      : null;
  }
  // A stranger learns nothing, not even that the schedule exists.
  if (!actor.member) return new ScheduleError('not_found', 'No such schedule');
  if (action === 'view') return null;
  // Any member may set any position (SU1, SU3) and their own settings (R3, PF1), until the race is completed.
  if (action === 'setPosition' || action === 'editOwn') {
    return completed
      ? new ScheduleError('read_only', 'This schedule is completed, so nothing in it can change')
      : null;
  }
  // Generation (G11, G12): any member may fill the open positions, until the race goes Live.
  if (action === 'generate') return generationRefusal(status);
  if (!actor.owner) {
    return new ScheduleError('forbidden', 'Only the schedule’s owner can do that');
  }
  if (action === 'regenerate') return generationRefusal(status);
  if (action === 'copy' || action === 'delete') return null;
  if (completed) {
    return new ScheduleError(
      'read_only',
      'This schedule is completed, so nothing in it can change',
    );
  }
  // The race's own lifecycle (L3, L5, L6): link and Go Live before the race, End race during it.
  if (action === 'endRace') {
    return status === 'live'
      ? null
      : new ScheduleError('invalid', 'Only a live schedule can end its race');
  }
  if ((action === 'link' || action === 'goLive') && status === 'live') {
    return new ScheduleError('invalid', 'The schedule is already live');
  }
  if (action === 'setStatus' && status === 'live') {
    return new ScheduleError('invalid', 'A live schedule changes status only with End race');
  }
  return null;
}

/** Generation stops once the race is Live (G11): from then on the plan changes through suggestions and edits. */
function generationRefusal(status: ScheduleStatus): ScheduleError | null {
  if (status === 'completed') {
    return new ScheduleError(
      'read_only',
      'This schedule is completed, so nothing in it can change',
    );
  }
  if (status === 'live') {
    return new ScheduleError(
      'invalid',
      'Generation is off while the schedule is Live. The plan changes through suggestions and edits.',
    );
  }
  return null;
}

export function can(actor: ScheduleActor, action: ScheduleAction, status: ScheduleStatus): boolean {
  return refusal(actor, action, status) === null;
}

/** Throws the refusal, if any. */
export function check(actor: ScheduleActor, action: ScheduleAction, status: ScheduleStatus): void {
  const refused = refusal(actor, action, status);
  if (refused) throw refused;
}

/** What the caller may do, for the page to show only what will work. */
export function canFlags(actor: ScheduleActor, status: ScheduleStatus): ScheduleCan {
  return {
    editSetup: can(actor, 'editSetup', status),
    setStatus: can(actor, 'setStatus', status),
    removeMember: can(actor, 'removeMember', status),
    copy: can(actor, 'copy', status),
    delete: can(actor, 'delete', status),
    setPosition: can(actor, 'setPosition', status),
    editOwn: can(actor, 'editOwn', status),
    generate: can(actor, 'generate', status),
    regenerate: can(actor, 'regenerate', status),
    link: can(actor, 'link', status),
    goLive: can(actor, 'goLive', status),
    endRace: can(actor, 'endRace', status),
  };
}
