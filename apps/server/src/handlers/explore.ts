import { Router, type Request, type RequestHandler } from 'express';
import type { CarPick } from '@iracing-engineer/types';
import { MetricError } from '../types/metrics.js';
import { validateExploreQuery } from '../utils/explore-validate.utils.js';
import {
  callerCar,
  carList,
  requireSession,
  viewerOf,
  type Viewer,
} from '../entities/session-access.js';
import { resolvePicks, standingsOf, type ResolvedPicks } from '../entities/explore/picks.js';
import type { StandingRow } from '../entities/overlays/metrics/aliases.js';
import type { CarRestriction } from '../utils/metrics-query.utils.js';

/** A session's standings: live from memory, else at its end. */
async function standingsFor(req: Request, sessionKey: string): Promise<StandingRow[]> {
  const live = req.app.sessions.get(sessionKey);
  if (live) return standingsOf(Object.values(live.race.getSnapshot().field));
  return req.app.explore.finishedStandings(sessionKey);
}

/**
 * The query's car picks in each session (Docs/Specs/live-session-charts.md §1), relative to the caller's car there, or
 * to `relativeTo` (Docs/Specs/race-control-insights-drawer.md §1).
 */
async function picksOf(
  req: Request,
  cars: readonly CarPick[],
  sessions: readonly string[],
  relativeTo: number | undefined,
): Promise<Map<string, ResolvedPicks>> {
  const relative = cars.some((p) => typeof p === 'string');
  const picks = new Map<string, ResolvedPicks>();
  for (const key of sessions) {
    const player = relative ? (relativeTo ?? (await callerCar(req, key))) : null;
    const standings = relative ? await standingsFor(req, key) : [];
    picks.set(key, resolvePicks(cars, key, player, standings));
  }
  return picks;
}

export interface ExploreRouterDeps {
  requireUser: RequestHandler;
}

/**
 * `/api/v1/explore` (Docs/Specs/contracts/explore-api.md), signed-in users only. A query reads only sessions the caller
 * may see, and car data only of their cars in each. Errors are MetricErrors, rendered by error_middleware.
 */
export function createExploreRouter({ requireUser }: ExploreRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/catalogue', (req, res) => {
    res.json(req.app.explore.catalogue());
  });

  router.post('/', async (req, res) => {
    const body: unknown = req.body;
    const raw =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>).query
        : undefined;
    const validation = validateExploreQuery(raw, req.app.explore.limits);
    if (!validation.ok)
      throw new MetricError('invalid', 'The query is not valid', validation.errors);
    const query = validation.query;
    const user = req.user as Viewer;

    if (query.sessions.length === 0) {
      const [newest] = await req.app.explore.sessions(1, viewerOf(user, req.app.config));
      if (!newest) throw new MetricError('not_found', 'No sessions yet');
      query.sessions = [newest.sessionKey];
    }

    const access = new Map<string, CarRestriction>();
    for (const key of query.sessions) {
      const { cars } = await requireSession(req, key);
      access.set(key, carList(cars));
    }
    const picks = query.filter.cars
      ? await picksOf(req, query.filter.cars, query.sessions, query.relativeTo)
      : undefined;
    res.json(await req.app.explore.run(user.id, query, access, picks));
  });

  return router;
}
