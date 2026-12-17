import { Router, type RequestHandler } from 'express';

/** How many of the newest race events `/events/recent` returns, as the hub's route did. */
const RECENT_EVENTS = 20;

/** The player's strategy snapshot: laps, fuel and pit analysis. */
export const getStrategy: RequestHandler = (req, res) => {
  res.json(req.app.pipeline.strategy.snapshot());
};

/** The field-wide race state, from memory (the Redis snapshot is written for outside readers). */
export const getRaceState: RequestHandler = (req, res) => {
  res.json(req.app.race.getSnapshot());
};

/**
 * The hub's routes read Redis keys nothing wrote, so they always answered 404. These serve the models directly; 404
 * still means there is no session.
 */
export const getFuelModel: RequestHandler = (req, res) => {
  if (!req.app.race.getSnapshot().session?.sessionId) return void res.status(404).json(null);
  res.json(req.app.pipeline.fuelModel.getSnapshot());
};

export const getTireModel: RequestHandler = (req, res) => {
  if (!req.app.race.getSnapshot().session?.sessionId) return void res.status(404).json(null);
  res.json(req.app.pipeline.tireModel.getSnapshot());
};

/** The newest race events of the current session, newest first; empty without a session. */
export const getRecentEvents: RequestHandler = async (req, res) => {
  const sessionId = req.app.race.getSnapshot().session?.sessionId;
  if (!sessionId) return void res.json([]);

  res.json(await req.app.raceEvents.recent(sessionId, RECENT_EVENTS));
};

export interface PipelineRouterDeps {
  requireUser: RequestHandler;
  /** Only callers who may watch the live session (Docs/Specs/session-bindings.md §5); others get 404. */
  requireLive: RequestHandler;
}

/** The live session's analysis: signed-in users who may watch it. */
export function createPipelineRouter({ requireUser, requireLive }: PipelineRouterDeps): Router {
  const router = Router();
  router.get('/strategy', requireUser, requireLive, getStrategy);
  router.get('/race-state', requireUser, requireLive, getRaceState);
  router.get('/fuel-model', requireUser, requireLive, getFuelModel);
  router.get('/tire-model', requireUser, requireLive, getTireModel);
  router.get('/events/recent', requireUser, requireLive, getRecentEvents);
  return router;
}
