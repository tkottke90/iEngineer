import type { Application, Request, RequestHandler, Response } from 'express';
import { LiveViewers } from './entities/live-viewers.js';
import type { Viewer } from './entities/session-access.js';
import { currentDashboard } from './dashboard.js';
import { currentRace } from './race.js';
import { recentEvents } from './race-events.js';
import { RedisConfigSchema } from './types/config.js';
import { contextOf } from './sessions.js';
import type { LiveFeed, View } from './utils/live-view.utils.js';

/** A feed's payload for a view: the subscribe reply, and the `<feed>:reset` sent when a socket's view changes. */
export async function liveSnapshot(
  app: Application,
  feed: LiveFeed,
  view: View
): Promise<Record<string, unknown>> {
  switch (feed) {
    case 'dashboard':
      return { ...currentDashboard(app, view) };
    case 'race':
      return { ...currentRace(app, view) };
    case 'events':
      return { ...(await recentEvents(app, view)) };
    case 'explorer':
      return { liveSessionKey: view.sessionKey };
  }
}

/**
 * Attaches `app.liveViewers` (Docs/Specs/live-views.md §1). Needs `app.channels`, `app.sessionMembership` and
 * `app.sessions`; listens for membership changes in `start`. A session opening, closing or changing, a change of
 * field client (which can change the player car) and membership changes re-check every view.
 */
export function setupLiveViewers(app: Application): LiveViewers {
  const { keyPrefix } = app.config.getSection('redis', RedisConfigSchema);
  app.liveViewers = new LiveViewers({
    config: app.config,
    membership: app.sessionMembership,
    isLive: (sessionKey) => app.sessions.get(sessionKey) !== null,
    playerCar: (sessionKey) => app.sessions.get(sessionKey)?.playerCar() ?? null,
    hasCar: (sessionKey, carIdx) => app.sessions.get(sessionKey)?.race.getSnapshot().field[carIdx] !== undefined,
    channels: app.channels,
    subscriber: app.redis.duplicate('session-members'),
    keyPrefix,
    snapshot: (feed, view) => liveSnapshot(app, feed, view),
    logger: app.logger.createChildLogger('live-viewers')
  });
  const reconcile = () => void app.liveViewers.reconcileAll();
  app.sessions.onTransition(reconcile);
  app.sessions.onFieldClientChange(reconcile);
  app.sessions.onOpened(reconcile);
  app.sessions.onClosed(reconcile);
  return app.liveViewers;
}

/** The caller's view, set by `createRequireLive`. */
export function viewOf(res: Response): View {
  return res.locals.view as View;
}

/**
 * REST twin of the socket views: the caller's view goes in `res.locals.view`; anyone with no view gets 404, as if there
 * were no live session.
 */
export function createRequireLive(
  viewersOf: (req: Request) => Pick<LiveViewers, 'viewFor'> = (req) => req.app.liveViewers
): RequestHandler {
  return (req, res, next) => {
    viewersOf(req)
      .viewFor(req.user as Viewer | undefined)
      .then((view) => {
        if (!view) return void res.status(404).json({ message: 'No live session' });
        res.locals.view = view;
        next();
      })
      .catch(next);
  };
}

/** Car data of the player car (strategy, fuel and tire models): only a view of the player car may read it. */
export const requirePlayerView: RequestHandler = (req, res, next) => {
  const view = viewOf(res);
  const context = contextOf(req.app, view);
  if (!context || view.carIdx === null || view.carIdx !== context.playerCar()) {
    return void res.status(404).json({ message: 'No telemetry from this car' });
  }
  next();
};
