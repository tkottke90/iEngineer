import type { EarlierSessionLaps, SessionEarlierLaps } from '@iracing-engineer/types';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { ZodBodyValidator, ZodQueryValidator } from '../middleware/validation.js';
import { teamReportFor } from '../entities/team-report.js';
import {
  accessDepsOf,
  requireSession,
  sessionAccess,
  SessionNotFound,
  type Viewer,
} from '../entities/session-access.js';
import { DataUnavailable } from '../errors/http.js';
import type { RaceEventCursor, RaceEventRow } from '../dao/race-events.dao.js';

export interface SessionsRouterDeps {
  requireUser: RequestHandler;
}

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;
/** An event type (`competitor:status_change`) or a prefix of one (`competitor:`). Never a LIKE wildcard. */
const EVENT_TYPE = /^[a-z_]+:[a-z_]+$/;
const EVENT_PREFIX = /^[a-z_]+:$/;

/** `${ts}:${id}` of the last row, base64url: opaque to the client. */
export function encodeCursor(row: Pick<RaceEventRow, 'ts' | 'id'>): string {
  return Buffer.from(`${row.ts.getTime()}:${row.id}`).toString('base64url');
}

export function decodeCursor(value: string): RaceEventCursor | null {
  const match = /^(\d+):(\d+)$/.exec(Buffer.from(value, 'base64url').toString());
  if (!match) return null;
  return { ts: new Date(Number(match[1])), id: BigInt(match[2]) };
}

export const EventsQuerySchema = z.object({
  type: z
    .string()
    .optional()
    .transform((value, ctx) => {
      const types: string[] = [];
      const prefixes: string[] = [];
      for (const entry of (value ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)) {
        if (EVENT_TYPE.test(entry)) types.push(entry);
        else if (EVENT_PREFIX.test(entry)) prefixes.push(entry);
        else ctx.addIssue({ code: 'custom', message: `Not an event type or prefix: ${entry}` });
      }
      return { types, prefixes };
    }),
  carIdx: z.coerce.number().int().min(0).optional(),
  after: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return undefined;
      const cursor = decodeCursor(value);
      if (!cursor) ctx.addIssue({ code: 'custom', message: 'Not a cursor from this API' });
      return cursor ?? undefined;
    }),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

type EventsQuery = z.output<typeof EventsQuerySchema>;

/** A car index: digits only, so an empty `carIdx=` is refused rather than read as 0. */
export const LapsQuerySchema = z.object({
  carIdx: z.string().regex(/^\d+$/, 'carIdx must be a car index').transform(Number),
});

type LapsQuery = z.output<typeof LapsQuerySchema>;

const count = z.number().int().min(1).max(10_000);

export const IncidentLimitsBodySchema = z
  .strictObject({
    carIdx: z.number().int().min(0),
    firstAt: count.nullable(),
    everyN: count.nullable(),
    dqAt: count.nullable(),
  })
  .refine((b) => b.firstAt === null || b.dqAt === null || b.dqAt > b.firstAt, {
    message: 'Disqualification must be above the first drive-through',
    path: ['dqAt'],
  });

/** The session, for a caller whose car `carIdx` is; another team's car answers as missing. */
async function requireCar(req: Request, carIdx: number): Promise<string> {
  const sessionKey = String(req.params.key);
  const access = await requireSession(req, sessionKey);
  if (access.cars !== 'all' && !access.cars.has(carIdx)) throw new SessionNotFound();
  return sessionKey;
}

function toEvent(row: RaceEventRow) {
  return {
    id: String(row.id),
    ts: row.ts.getTime(),
    type: row.type,
    sessionTime: row.sessionTime,
    lap: row.lap,
    lapDistPct: row.lapDistPct,
    carIdx: row.carIdx,
    payload: row.payload,
  };
}

/**
 * `/api/v1/sessions`, signed-in users only. `GET /:key/events` pages through a session's race events, oldest first:
 * `type` (comma-separated types or `prefix:`), `carIdx`, `after` (the previous page's `next`), `limit` (1–1000).
 * `GET /:key/laps?carIdx=N` answers one of the caller's cars' laps and stints for the whole session
 * (Docs/Specs/race-control-lap-history.md §1). `GET /:key/laps/earlier?carIdx=N` answers the same car's laps in the
 * event's earlier sessions (Docs/Specs/race-control-earlier-laps.md).
 */
export function createSessionsRouter({ requireUser }: SessionsRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/:key/events', ZodQueryValidator(EventsQuerySchema), async (req, res) => {
    const query = req.query as unknown as EventsQuery;
    // A session the caller is not bound to answers as missing (Docs/Specs/session-bindings.md §4).
    await requireSession(req, String(req.params.key));
    const rows = await req.app.dao.raceEvents.page({
      sessionKey: String(req.params.key),
      types: query.type.types,
      prefixes: query.type.prefixes,
      carIdx: query.carIdx,
      after: query.after,
      limit: query.limit,
    });

    const last = rows[rows.length - 1];
    res.json({
      events: rows.map(toEvent),
      next: last && rows.length === query.limit ? encodeCursor(last) : null,
    });
  });

  router.get('/:key/laps', ZodQueryValidator(LapsQuerySchema), async (req, res) => {
    const sessionKey = String(req.params.key);
    const { carIdx } = req.query as unknown as LapsQuery;
    const access = await requireSession(req, sessionKey);
    // Laps carry fuel, which is car data: another team's car answers as missing, like a session the caller cannot see.
    if (access.cars !== 'all' && !access.cars.has(carIdx)) throw new SessionNotFound();

    try {
      res.json(await req.app.dao.laps.forCar(sessionKey, carIdx));
    } catch (error) {
      req.logger?.warn('Lap history unavailable', { sessionKey, carIdx, error: String(error) });
      throw new DataUnavailable();
    }
  });

  router.get('/:key/laps/earlier', ZodQueryValidator(LapsQuerySchema), async (req, res) => {
    const sessionKey = String(req.params.key);
    const { carIdx } = req.query as unknown as LapsQuery;
    const access = await requireSession(req, sessionKey);
    if (access.cars !== 'all' && !access.cars.has(carIdx)) throw new SessionNotFound();

    try {
      const cars = await req.app.dao.laps.earlierCars(sessionKey, carIdx);
      const sessions = new Map<string, EarlierSessionLaps>();
      for (const car of cars ?? []) {
        if (sessions.has(car.sessionKey)) continue;
        // Each session is checked on its own: the car there must be the caller's too.
        const there = await sessionAccess(req.user as Viewer, car.sessionKey, accessDepsOf(req));
        if (!there.visible || (there.cars !== 'all' && !there.cars.has(car.carIdx))) continue;
        const laps = await req.app.dao.laps.forCar(car.sessionKey, car.carIdx);
        if (laps.laps.length === 0) continue;
        const { sessionNum, sessionType } = car;
        sessions.set(car.sessionKey, { ...laps, sessionNum, sessionType });
      }
      const body: SessionEarlierLaps = { sessions: [...sessions.values()], pending: cars === null };
      res.json(body);
    } catch (error) {
      req.logger?.warn('Earlier laps unavailable', { sessionKey, carIdx, error: String(error) });
      throw new DataUnavailable();
    }
  });

  router.get('/:key/team', ZodQueryValidator(LapsQuerySchema), async (req, res) => {
    const { carIdx } = req.query as unknown as LapsQuery;
    const sessionKey = await requireCar(req, carIdx);
    try {
      res.json(await teamReportFor(req.app, req.user!.id, sessionKey, carIdx));
    } catch (error) {
      req.logger?.warn('Team report unavailable', { sessionKey, carIdx, error: String(error) });
      throw new DataUnavailable();
    }
  });

  router.put(
    '/:key/incident-limits',
    ZodBodyValidator(IncidentLimitsBodySchema),
    async (req, res) => {
      const { carIdx, firstAt, everyN, dqAt } = req.body as z.output<
        typeof IncidentLimitsBodySchema
      >;
      const sessionKey = await requireCar(req, carIdx);
      const limits = firstAt === null ? null : { firstAt, everyN, dqAt };
      try {
        await req.app.dao.team.saveLimits(sessionKey, limits);
      } catch (error) {
        req.logger?.warn('Incident limits not saved', { sessionKey, error: String(error) });
        throw new DataUnavailable();
      }
      res.json({ limits });
    },
  );

  return router;
}
