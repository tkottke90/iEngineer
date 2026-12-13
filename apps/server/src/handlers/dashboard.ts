import { Router, type RequestHandler } from 'express';
import { requireUser } from '../middleware/auth.js';
import { currentDashboard } from '../dashboard.js';

/** The dashboard snapshot, for anything that is not a socket subscriber. */
export const getDashboard: RequestHandler = (req, res) => {
  res.json(currentDashboard(req.app));
};

export const DashboardRouter = Router();

DashboardRouter.get('/dashboard', requireUser, getDashboard);
