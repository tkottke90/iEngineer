import type {
  ApplyPlanRequest,
  DiscordDestination,
  ScheduleAlertsStatus,
  ScheduleActuals,
  ScheduleCorrectionKey,
  ScheduleCorrectionRequest,
  ScheduleLinkChoice,
  ScheduleLinkRequest,
  HandSetStatus,
  MySchedulePatch,
  PositionAnswer,
  PositionRole,
  ReplanRequest,
  ScheduleChangePage,
  ScheduleDetail,
  ScheduleForecast,
  ScheduleListItem,
  ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import { apiFetch, apiSend } from './api';

// The schedule API (Docs/Specs/schedule-core.md §2, schedule-signup.md §3).

const BASE = '/api/v1/schedules';

/** Sends one request: GET without a body, the rest with a JSON body. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export const request: Requester = <T>(method: string, path: string, body?: unknown) =>
  method === 'GET' ? apiFetch<T>(path) : apiSend<T>(method, path, body);

const schedulePath = (id: number) => `${BASE}/${id}`;

export function listSchedules(send: Requester = request): Promise<ScheduleListItem[]> {
  return send('GET', BASE);
}

export function createSchedule(send: Requester = request): Promise<ScheduleDetail> {
  return send('POST', BASE);
}

export function getSchedule(id: number, send: Requester = request): Promise<ScheduleDetail> {
  return send('GET', schedulePath(id));
}

export function updateSchedule(
  id: number,
  patch: ScheduleSettingsPatch,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('PATCH', schedulePath(id), patch);
}

export function setScheduleStatus(
  id: number,
  status: HandSetStatus,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('PUT', `${schedulePath(id)}/status`, { status });
}

/** Whether the schedule sends alerts, and who acknowledged (Docs/Specs/discord-schedule-alerts.md §2). */
export function getScheduleAlerts(
  id: number,
  send: Requester = request,
): Promise<ScheduleAlertsStatus> {
  return send('GET', `${schedulePath(id)}/alerts`);
}

/** Where the schedule's alerts post; null for nowhere. The owner's. */
export function setScheduleChannel(
  id: number,
  destination: DiscordDestination | null,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('PUT', `${schedulePath(id)}/discord`, { destination });
}

/** Posts a test message, with a Confirm button, to the schedule's alert channel. The owner's. */
export function sendScheduleTest(id: number, send: Requester = request): Promise<void> {
  return send('POST', `${schedulePath(id)}/discord/test`);
}

export function copySchedule(id: number, send: Requester = request): Promise<ScheduleDetail> {
  return send('POST', `${schedulePath(id)}/copy`);
}

export function deleteSchedule(id: number, send: Requester = request): Promise<void> {
  return send('DELETE', schedulePath(id));
}

export function removeScheduleMember(
  id: number,
  userId: number,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('DELETE', `${schedulePath(id)}/members/${userId}`);
}

/** A page of the change log, newest first; `before` is the previous page's `next`. */
/**
 * A page of the history by change group, newest first: older than `before` (paging back), or newer than `after` (what
 * a live update fetches).
 */
export function listScheduleChanges(
  id: number,
  cursor: { before?: string; after?: string } = {},
  send: Requester = request,
): Promise<ScheduleChangePage> {
  const query = new URLSearchParams();
  if (cursor.before !== undefined) query.set('before', cursor.before);
  if (cursor.after !== undefined) query.set('after', cursor.after);
  const text = query.toString();
  return send('GET', `${schedulePath(id)}/changes${text ? `?${text}` : ''}`);
}

/** Joins the schedule a link opens, answering its id (SU13). */
export function joinSchedule(token: string, send: Requester = request): Promise<{ id: number }> {
  return send('POST', `${BASE}/join/${encodeURIComponent(token)}`);
}

/** Sets, replaces or clears (null) one position. */
export function setSchedulePosition(
  id: number,
  slotNo: number,
  role: PositionRole,
  userId: number | null,
  send: Requester = request,
): Promise<PositionAnswer> {
  return send('PUT', `${schedulePath(id)}/positions/${slotNo}/${role}`, { userId });
}

/** Changes the caller's own availability, driving preferences or alert lead time. */
export function updateMyScheduleSettings(
  id: number,
  patch: MySchedulePatch,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('PATCH', `${schedulePath(id)}/me`, patch);
}

/** Reverts one change group (Docs/Specs/schedule-undo-live.md §2), answering the schedule afterwards. */
export function undoScheduleChange(
  id: number,
  groupId: string,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('POST', `${schedulePath(id)}/undo`, { groupId });
}

/** Puts every position back to how it was right after group `to`. */
export function restoreSchedulePositions(
  id: number,
  to: string,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('POST', `${schedulePath(id)}/restore`, { to });
}

/** Applies a generated plan (Docs/Specs/schedule-generate.md §2): one change group, refused if the plan moved on. */
export function applySchedulePlan(
  id: number,
  body: ApplyPlanRequest,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('POST', `${schedulePath(id)}/plan`, body);
}

/** Applies a way to adjust while Live (Docs/Specs/schedule-replan.md §3); answers the schedule. */
export function replanSchedule(
  id: number,
  body: ReplanRequest,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('POST', `${schedulePath(id)}/replan`, body);
}

/** The owner's live sessions the schedule could link to now (Docs/Specs/schedule-session-link.md §1). */
export function listLinkSessions(
  id: number,
  send: Requester = request,
): Promise<ScheduleLinkChoice[]> {
  return send('GET', `${schedulePath(id)}/link/sessions`);
}

/** Links to a live session now, or arms for the owner's next session on race day. */
export function linkSchedule(
  id: number,
  body: ScheduleLinkRequest,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('PUT', `${schedulePath(id)}/link`, body);
}

/** Cancels an armed link or unlinks. */
export function unlinkSchedule(id: number, send: Requester = request): Promise<ScheduleDetail> {
  return send('DELETE', `${schedulePath(id)}/link`);
}

export function goLiveSchedule(id: number, send: Requester = request): Promise<ScheduleDetail> {
  return send('POST', `${schedulePath(id)}/go-live`);
}

/** Ends the race (L6): `name` is what the owner typed, which must be the schedule's name. */
export function endScheduleRace(
  id: number,
  name: string,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('POST', `${schedulePath(id)}/end-race`, { name });
}

/** What happened in the linked Race session (Docs/Specs/schedule-actuals.md §2). */
export function getScheduleActuals(
  id: number,
  send: Requester = request,
): Promise<ScheduleActuals> {
  return send('GET', `${schedulePath(id)}/actuals`);
}

/** The race re-projected from what happened (Docs/Specs/schedule-forecast.md §3). */
export function getScheduleForecast(
  id: number,
  send: Requester = request,
): Promise<ScheduleForecast> {
  return send('GET', `${schedulePath(id)}/forecast`);
}

/** Corrects one recorded value of the race by hand (Docs/Specs/schedule-corrections.md §2); answers the actuals. */
export function setScheduleCorrection(
  id: number,
  body: ScheduleCorrectionRequest,
  send: Requester = request,
): Promise<ScheduleActuals> {
  return send('PUT', `${schedulePath(id)}/corrections`, body);
}

/** Puts a corrected value back to what telemetry recorded; answers the actuals. */
export function removeScheduleCorrection(
  id: number,
  key: ScheduleCorrectionKey,
  send: Requester = request,
): Promise<ScheduleActuals> {
  return send('DELETE', `${schedulePath(id)}/corrections`, key);
}

/** Pins or unpins a slot (Docs/Specs/schedule-locks-pins.md §2); answers the schedule. */
export function setSchedulePin(
  id: number,
  slotNo: number,
  pinned: boolean,
  send: Requester = request,
): Promise<ScheduleDetail> {
  return send('PUT', `${schedulePath(id)}/pins/${slotNo}`, { pinned });
}
