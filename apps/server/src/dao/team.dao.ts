import type { IncidentLimits, TeamReportInput } from '@iracing-engineer/types';
import type { Db } from '../prisma/db.js';

export type TeamRecords = Pick<
  TeamReportInput,
  'laps' | 'stints' | 'incidents' | 'seen' | 'limits' | 'startedAt'
> & { sessionType: string | null };

/**
 * What the team report reads for one car, and the session's incident limits (Docs/Specs/spotter-insights-views.md).
 * Read on request only, never on the live path. Not a `BaseDao`: these tables have composite or text keys.
 */
export class TeamDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): TeamDao {
    return new TeamDao(db);
  }

  async records(sessionKey: string, carIdx: number): Promise<TeamRecords> {
    const { Laps, Stints, CarIncidents, CarOccupancy, Sessions } = this.db.orm.public;
    const [laps, stints, incidents, occupancy, session, limits] = await Promise.all([
      Laps.where((l) => l.sessionKey.eq(sessionKey))
        .where((l) => l.carIdx.eq(carIdx))
        .all(),
      Stints.where((s) => s.sessionKey.eq(sessionKey))
        .where((s) => s.carIdx.eq(carIdx))
        .orderBy([(s) => s.stintNo.asc()])
        .all(),
      CarIncidents.where((i) => i.sessionKey.eq(sessionKey))
        .where((i) => i.carIdx.eq(carIdx))
        .all(),
      CarOccupancy.where((o) => o.sessionKey.eq(sessionKey))
        .where((o) => o.carIdx.eq(carIdx))
        .orderBy([(o) => o.startedAt.asc()])
        .all(),
      Sessions.where((s) => s.sessionKey.eq(sessionKey)).first(),
      this.limits(sessionKey),
    ]);
    // Oldest first, so a later row's name wins.
    const seen = new Map<string, string>();
    for (const o of occupancy) {
      if (o.driverId !== null) seen.set(o.driverId, o.driverName ?? seen.get(o.driverId) ?? '');
    }
    for (const [id, name] of seen) if (!name) seen.set(id, 'Unknown driver');
    return {
      laps: laps.map((l) => ({
        driverId: l.driverId,
        lapTime: l.lapTime,
        validForPace: l.validForPace,
      })),
      stints: stints.map((s) => ({
        driverId: s.driverId,
        startedAt: new Date(s.startedAt).getTime(),
        endedAt: s.endedAt === null ? null : new Date(s.endedAt).getTime(),
      })),
      incidents: incidents.map((i) => ({
        driverId: i.driverId,
        ts: new Date(i.ts).getTime(),
        delta: i.delta,
      })),
      seen,
      limits,
      startedAt: session ? new Date(session.startedAt).getTime() : null,
      sessionType: session?.sessionType ?? null,
    };
  }

  async limits(sessionKey: string): Promise<IncidentLimits | null> {
    const row = await this.db.orm.public.SessionIncidentLimits.where((l) =>
      l.sessionKey.eq(sessionKey),
    ).first();
    return row ? { firstAt: row.firstAt, everyN: row.everyN, dqAt: row.dqAt } : null;
  }

  async saveLimits(sessionKey: string, limits: IncidentLimits | null): Promise<void> {
    const { SessionIncidentLimits } = this.db.orm.public;
    if (!limits) {
      await SessionIncidentLimits.where((l) => l.sessionKey.eq(sessionKey)).delete();
      return;
    }
    await SessionIncidentLimits.upsert({
      create: { sessionKey, ...limits },
      update: { ...limits },
      conflictOn: { sessionKey },
    });
  }
}
