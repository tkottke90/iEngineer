import { teamReportOf, type TeamReport, type TeamReportInput } from '@iracing-engineer/types';
import type { Application } from 'express';

// Gathers the team report's inputs: the records, the live car and a linked schedule
// (Docs/Specs/spotter-insights-views.md).

/** The figures of the newest schedule linked to this car that the caller belongs to; null when there is none. */
async function scheduleOf(
  app: Application,
  userId: number,
  sessionKey: string,
  carIdx: number,
): Promise<TeamReportInput['schedule']> {
  const base = sessionKey.slice(0, sessionKey.lastIndexOf(':'));
  for (const id of await app.dao.schedules.linkedIdsFor(base, carIdx)) {
    const forecast = await app.scheduleForecast.forecastFor(id, userId).catch((error: unknown) => {
      // Not a member: the schedule's roster is not theirs to see.
      if ((error as { code?: string }).code === 'not_found') return null;
      throw error;
    });
    if (!forecast) continue;
    const { fairShare } = forecast;
    const userIds = fairShare.drivers.flatMap((d) => (d.userId === null ? [] : [d.userId]));
    const accounts = await app.dao.schedules.iracingIdsOf(userIds);
    const idOf = new Map([...accounts].map(([iracingId, user]) => [user, iracingId]));
    return {
      value: fairShare.value,
      driverCount: fairShare.driverCount,
      projectedLaps: forecast.projectedLaps,
      drivers: fairShare.drivers.map((d) => ({
        driverId: d.userId === null ? null : (idOf.get(d.userId) ?? null),
        name: d.name,
        warning: d.warning,
        optedOut: d.optedOut,
      })),
    };
  }
  return null;
}

export async function teamReportFor(
  app: Application,
  userId: number,
  sessionKey: string,
  carIdx: number,
): Promise<TeamReport> {
  const { sessionType, ...records } = await app.dao.team.records(sessionKey, carIdx);
  const context = app.sessions?.get(sessionKey);
  const live = context && context.key === sessionKey ? context : null;
  const state = live?.race.getSnapshot();
  const session = state?.session;
  const race = (session?.sessionType ?? sessionType) === 'Race';
  const car = state?.field[carIdx];
  return teamReportOf({
    ...records,
    sessionKey,
    carIdx,
    race,
    teamIncidents: live?.pipeline.cars.teamIncidents(carIdx) ?? null,
    lapCompleted: car && car.lapCompleted >= 0 ? car.lapCompleted : null,
    lapsTotal: session?.lapsTotal ?? null,
    timeRemainingS: session?.timeRemaining ?? null,
    now: Date.now(),
    schedule: race ? await scheduleOf(app, userId, sessionKey, carIdx) : null,
  });
}
