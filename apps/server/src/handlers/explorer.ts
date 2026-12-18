import { Router, type RequestHandler } from 'express';
import type { ExplorerAccess } from '../entities/explorer/explorer-service.js';
import { accessDepsOf, requireSession, sessionAccess, viewerOf, type Viewer } from '../entities/session-access.js';

export interface ExplorerRouterDeps {
  requireUser: RequestHandler;
}

/**
 * `/api/v1/explorer`, signed-in users only: the slice for the query (session, cars, drivers, point, axis, scope,
 * metric, lines). A session the caller is not bound to is 404; otherwise 200, and a database problem is a slice whose
 * `state` is `unavailable`, never an error status.
 */
export function createExplorerRouter({ requireUser }: ExplorerRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', async (req, res) => {
    const query: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.query)) {
      if (typeof value === 'string') query[key] = value;
    }
    // Only the caller's sessions, and car data only for their cars (Docs/Specs/session-bindings.md §4).
    const user = req.user as Viewer;
    const deps = accessDepsOf(req);
    if (query.session) await requireSession(req, query.session);
    const live = await req.app.sessionMembership.liveViewOf(user.id).catch(() => null);
    const access: ExplorerAccess = {
      viewer: viewerOf(user, req.app.config),
      liveKey: live?.sessionKey ?? null,
      carsOf: async (key) => (await sessionAccess(user, key, deps)).cars,
      userId: user.id
    };
    res.json(await req.app.explorer.slice(query, access));
  });

  return router;
}
