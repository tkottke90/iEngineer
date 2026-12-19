import type {
  HandSetStatus,
  MySchedulePatch,
  PositionAnswer,
  PositionRole,
  ScheduleChangePage,
  ScheduleDetail,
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
export function listScheduleChanges(
  id: number,
  before: string | null = null,
  send: Requester = request,
): Promise<ScheduleChangePage> {
  const query = before === null ? '' : `?before=${encodeURIComponent(before)}`;
  return send('GET', `${schedulePath(id)}/changes${query}`);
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
