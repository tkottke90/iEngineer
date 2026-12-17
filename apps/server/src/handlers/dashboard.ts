import { Router, type RequestHandler } from 'express';
import { currentDashboard } from '../dashboard.js';

/** The dashboard snapshot, for anything that is not a socket subscriber. */
export const getDashboard: RequestHandler = (req, res) => {
  res.json(currentDashboard(req.app));
};

export interface DashboardRouterDeps {
  requireUser: RequestHandler;
  /** Only callers who may watch the live session (Docs/Specs/session-bindings.md §5); others get 404. */
  requireLive: RequestHandler;
}

export function createDashboardRouter({ requireUser, requireLive }: DashboardRouterDeps): Router {
  const router = Router();
  router.get('/dashboard', requireUser, requireLive, getDashboard);
  return router;
}
