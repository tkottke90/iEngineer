import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { ZodQueryValidator } from '../middleware/validation.js';
import { requireSession } from '../entities/session-access.js';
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

  return router;
}
