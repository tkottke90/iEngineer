import { expect, type APIRequestContext } from '@playwright/test';
import type {
  ActualPeriod,
  ScheduleActuals,
  ScheduleForecast,
  ScheduleListItem,
} from '@iracing-engineer/types';

// The schedule API as the signed-in user sees it (page.request carries their session): for setting up a suite and for
// checking state beyond the page.

export async function scheduleIdOf(request: APIRequestContext, name: string): Promise<number> {
  const response = await request.get('/api/v1/schedules');
  expect(response.ok(), 'The schedule list should load').toBe(true);
  const schedule = ((await response.json()) as ScheduleListItem[]).find((s) => s.name === name);
  expect(schedule, `${name} should be in the list`).toBeDefined();
  return schedule!.id;
}

export async function actualsOf(request: APIRequestContext, id: number): Promise<ScheduleActuals> {
  const response = await request.get(`/api/v1/schedules/${id}/actuals`);
  expect(response.ok(), `Schedule ${id}'s actuals should load`).toBe(true);
  return (await response.json()) as ScheduleActuals;
}

export async function forecastOf(
  request: APIRequestContext,
  id: number,
): Promise<ScheduleForecast> {
  const response = await request.get(`/api/v1/schedules/${id}/forecast`);
  expect(response.ok(), `Schedule ${id}'s forecast should load`).toBe(true);
  return (await response.json()) as ScheduleForecast;
}

/** Sets how long a stop, or its repair time, must be to count as a repair (30 s at the least). */
export async function setRepairThreshold(
  request: APIRequestContext,
  id: number,
  seconds: number,
): Promise<void> {
  const response = await request.patch(`/api/v1/schedules/${id}`, {
    data: { repairThresholdS: seconds },
  });
  expect(response.ok(), `Schedule ${id}'s repair threshold should save`).toBe(true);
}

/** The period under way: the slot whose driver is in the car. */
export function runningPeriodOf(actuals: ScheduleActuals): ActualPeriod {
  const running = actuals.periods.find((p) => p.running);
  expect(running, 'A period should be running').toBeDefined();
  return running!;
}

/** Laps the car has completed in the race, every period's together: the race's last lap number. */
export function lapsCompletedOf(actuals: ScheduleActuals): number {
  return actuals.periods.reduce((total, p) => total + p.laps, 0);
}
