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

export const PipelineRouter = Router();

PipelineRouter.get('/strategy', getStrategy);
PipelineRouter.get('/race-state', getRaceState);
PipelineRouter.get('/fuel-model', getFuelModel);
PipelineRouter.get('/tire-model', getTireModel);
PipelineRouter.get('/events/recent', getRecentEvents);
