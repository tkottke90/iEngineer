import { Router, type Request, type RequestHandler, type Response } from 'express';
import { requireAnalysedView, viewOf } from '../live-viewers.js';
import { contextOf } from '../sessions.js';
import type { SessionContext } from '../entities/session-context.js';
import { currentRace } from '../race.js';
import { recentEvents } from '../race-events.js';

/** How many of the newest race events `/events/recent` returns, as the hub's route did. */
const RECENT_EVENTS = 20;

/** The caller's view's session, or a 404 already sent when it has just closed. */
function contextFor(req: Request, res: Response): SessionContext | null {
  const context = contextOf(req.app, viewOf(res));
  if (!context) res.status(404).json(null);
  return context;
}

/** The view's car's strategy snapshot: laps, fuel and pit analysis. */
export const getStrategy: RequestHandler = (req, res) => {
  const context = contextFor(req, res);
  if (!context) return;
  const analysis = context.pipeline.analysisOf(viewOf(res).carIdx);
  if (!analysis) return void res.status(404).json({ message: 'No telemetry from this car' });
  res.json(analysis.strategy.snapshot());
};

/** The caller's view of the race state, from memory (the Redis snapshot is written for outside readers). */
export const getRaceState: RequestHandler = (req, res) => {
  res.json(currentRace(req.app, viewOf(res)));
};

/**
 * The hub's routes read Redis keys nothing wrote, so they always answered 404. These serve the models directly; 404
 * still means there is no session.
 */
export const getFuelModel: RequestHandler = (req, res) => {
  const context = contextFor(req, res);
  if (!context) return;
  const analysis = context.pipeline.analysisOf(viewOf(res).carIdx);
  if (!context.race.getSnapshot().session?.sessionId || !analysis)
    return void res.status(404).json(null);
  res.json(analysis.fuelModel.getSnapshot());
};

export const getTireModel: RequestHandler = (req, res) => {
  const context = contextFor(req, res);
  if (!context) return;
  const analysis = context.pipeline.analysisOf(viewOf(res).carIdx);
  if (!context.race.getSnapshot().session?.sessionId || !analysis)
    return void res.status(404).json(null);
  res.json(analysis.tireModel.getSnapshot());
};

/** The newest race events of the current session the caller's view may see, newest first; empty without a session. */
export const getRecentEvents: RequestHandler = async (req, res) => {
  res.json((await recentEvents(req.app, viewOf(res), RECENT_EVENTS)).events);
};

export interface PipelineRouterDeps {
  requireUser: RequestHandler;
  /** Only callers with a view of the live session (Docs/Specs/live-views.md); others get 404. */
  requireLive: RequestHandler;
}

/** The live session's analysis: signed-in users with a view of it; the player car's data only to its view. */
export function createPipelineRouter({ requireUser, requireLive }: PipelineRouterDeps): Router {
  const router = Router();
  router.get('/strategy', requireUser, requireLive, requireAnalysedView, getStrategy);
  router.get('/race-state', requireUser, requireLive, getRaceState);
  router.get('/fuel-model', requireUser, requireLive, requireAnalysedView, getFuelModel);
  router.get('/tire-model', requireUser, requireLive, requireAnalysedView, getTireModel);
  router.get('/events/recent', requireUser, requireLive, getRecentEvents);
  return router;
}
