import { Router, type RequestHandler } from 'express';
import { MetricError } from '../types/metrics.js';
import { validateExploreQuery } from '../utils/explore-validate.utils.js';
import { carList, requireSession, viewerOf, type Viewer } from '../entities/session-access.js';
import type { CarRestriction } from '../utils/metrics-query.utils.js';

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
    const raw = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).query : undefined;
    const validation = validateExploreQuery(raw, req.app.explore.limits);
    if (!validation.ok) throw new MetricError('invalid', 'The query is not valid', validation.errors);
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
    res.json(await req.app.explore.run(user.id, query, access));
  });

  return router;
}
