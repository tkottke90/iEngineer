import { Router, type RequestHandler } from 'express';

export interface ExplorerRouterDeps {
  requireUser: RequestHandler;
}

/**
 * `/api/v1/explorer`, signed-in users only: the slice for the query (session, cars, drivers, point, axis, scope,
 * metric, lines). Always 200; a database problem is a slice whose `state` is `unavailable`, never an error status.
 */
export function createExplorerRouter({ requireUser }: ExplorerRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', async (req, res) => {
    const query: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.query)) {
      if (typeof value === 'string') query[key] = value;
    }
    res.json(await req.app.explorer.slice(query));
  });

  return router;
}
