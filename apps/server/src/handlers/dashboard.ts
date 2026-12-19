import { Router, type RequestHandler } from 'express';
import { currentDashboard } from '../dashboard.js';
import { viewOf } from '../live-viewers.js';

/** The caller's dashboard view, for anything that is not a socket subscriber. */
export const getDashboard: RequestHandler = (req, res) => {
  res.json(currentDashboard(req.app, viewOf(res)));
};

export interface DashboardRouterDeps {
  requireUser: RequestHandler;
  /** Only callers with a view of the live session (Docs/Specs/live-views.md); others get 404. */
  requireLive: RequestHandler;
}

export function createDashboardRouter({ requireUser, requireLive }: DashboardRouterDeps): Router {
  const router = Router();
  router.get('/dashboard', requireUser, requireLive, getDashboard);
  return router;
}
