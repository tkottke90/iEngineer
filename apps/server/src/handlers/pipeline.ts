import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { BadRequestError } from '../errors/http.js';
import { RepairClearError } from '../errors/repair-clear-error.js';
import { StopMarkUnavailable } from '../errors/stop-mark-error.js';
import { requireSession, SessionNotFound } from '../entities/session-access.js';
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

const ClearTarget = z.object({
  sessionKey: z.string().min(1).max(64),
  carIdx: z.number().int().min(0).max(1023),
});

/**
 * A spotter clears the repair time held for the car, because they know the repair was done (Docs/Specs/hold-repair-time.md
 * §3). Only the caller's own car, as the laps route; the clear is a race event, so who did it and what it was last.
 */
export const clearHeldRepair: RequestHandler = async (req, res) => {
  // The page names the car it shows: the caller's REST view cannot know which of their live schedules the socket picked.
  const target = ClearTarget.safeParse(req.body);
  if (!target.success) throw new BadRequestError('Name the session and the car to clear');
  const { sessionKey, carIdx } = target.data;
  const access = await requireSession(req, sessionKey);
  // Another team's car answers as missing, like a session the caller cannot see.
  if (access.cars !== 'all' && !access.cars.has(carIdx)) throw new SessionNotFound();
  const context = contextOf(req.app, { sessionKey, carIdx });
  const analysis = context?.pipeline.analysisOf(carIdx);
  const sessionId = context?.race.getSnapshot().session?.sessionId;
  if (!analysis || !sessionId) throw new SessionNotFound();

  const now = Date.now();
  // While the game reports it the next frame would put it back: there is nothing to clear by hand.
  if (analysis.strategy.reportingRepair(now))
    throw new RepairClearError('repair_reported', 'The game is reporting the repair time');
  const cleared = analysis.strategy.clearHeldRepair(now);
  if (!cleared) throw new RepairClearError('nothing_held', 'No repair time is held for this car');

  const live = analysis.frames().live;
  await req.app.raceEvents
    .publish(
      {
        type: 'hero:repair_cleared',
        sessionId,
        carIdx,
        sessionTime: live?.sessionTime ?? null,
        lapNumber: live?.lapCompleted ?? null,
        lapDistPct: live?.lapDistPct ?? null,
        payload: {
          userId: req.user?.id ?? null,
          name: req.user?.displayName ?? null,
          clearedS: cleared.leftS,
          optClearedS: cleared.optLeftS,
          seenAt: cleared.seenAt,
        },
      },
      sessionId,
      now,
    )
    .catch((error: unknown) =>
      req.logger?.warn('Repair clear event not published', { error: String(error) }),
    );
  res.json({ cleared: { leftS: cleared.leftS, optLeftS: cleared.optLeftS } });
};

const StopMarkBody = ClearTarget.extend({
  lap: z.number().int().min(0).max(100_000),
  /** null removes the mark. */
  mark: z.enum(['splash', 'none', 'fill', 'entered']).nullable(),
  litres: z.number().positive().max(10_000).nullable().optional(),
});

/**
 * A spotter says what a stop did to the fuel, or when the last one was made before the server saw the session
 * (Docs/Specs/pit-plan-next-stop.md). Only the caller's own car. Stored first, then applied to the running analysis.
 */
export const setStopMark: RequestHandler = async (req, res) => {
  const body = StopMarkBody.safeParse(req.body);
  if (!body.success) throw new BadRequestError('Name the session, the car, the lap and the mark');
  const { sessionKey, carIdx, lap, mark } = body.data;
  const access = await requireSession(req, sessionKey);
  if (access.cars !== 'all' && !access.cars.has(carIdx)) throw new SessionNotFound();
  const analysis = contextOf(req.app, { sessionKey, carIdx })?.pipeline.analysisOf(carIdx);
  if (!analysis) throw new SessionNotFound();

  const { fuel, pit } = analysis.strategy.snapshot();
  const litres = mark === 'splash' ? (body.data.litres ?? null) : null;
  if (mark === 'splash') {
    if (litres === null) throw new BadRequestError('A splash needs the litres added');
    if (fuel.tankCapacity !== null && litres > fuel.tankCapacity)
      throw new BadRequestError(`litres is more than the tank holds (${fuel.tankCapacity} L)`);
  }
  const current = pit.nextStop?.currentLap ?? null;
  if (mark === 'entered' && current !== null && lap > current)
    throw new BadRequestError(`lap is after the current lap (${current})`);

  const stored = mark === null ? null : { lap, mark, litres };
  try {
    await req.app.dao.stops.setMark(sessionKey, carIdx, lap, stored, req.user?.displayName ?? null);
  } catch (error) {
    req.logger?.warn('Stop mark not saved', { error: String(error) });
    throw new StopMarkUnavailable();
  }
  analysis.setMark(lap, stored);
  res.json({ mark: stored });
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
  router.post('/strategy/repair/clear', requireUser, clearHeldRepair);
  router.put('/strategy/stops', requireUser, setStopMark);
  router.get('/race-state', requireUser, requireLive, getRaceState);
  router.get('/fuel-model', requireUser, requireLive, requireAnalysedView, getFuelModel);
  router.get('/tire-model', requireUser, requireLive, requireAnalysedView, getTireModel);
  router.get('/events/recent', requireUser, requireLive, getRecentEvents);
  return router;
}
