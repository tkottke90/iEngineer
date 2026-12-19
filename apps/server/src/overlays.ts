import path from 'node:path';
import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { OverlayService } from './entities/overlays/overlay-service.js';
import { DatabaseConfigSchema } from './types/config.js';
import { carList, sessionAccess } from './entities/session-access.js';

// The server's public/ (src/../public or dist/../public), where an operator may put assets/wsu.style.css.
const PUBLIC_DIR = path.resolve(import.meta.dirname, '..', 'public');

/** Attaches overlays on a pool of their own. Nothing loads until `app.overlays.start()`. Needs `app.sessions`. */
export function setupOverlays(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.overlays = new OverlayService(
    connectionUrl(database),
    app.logger.createChildLogger('overlays'),
    {
      // An analysed car reads its own telemetry (whose session info names it the player) and strategy; any other car
      // the session's, without car data (Docs/Specs/per-car-analysis.md §3).
      inputsFor: (sessionKey, carIdx) => {
        const context = app.sessions.get(sessionKey);
        if (!context) return null;
        const analysis = context.pipeline.analysisOf(carIdx);
        return {
          telemetry: (analysis && context.carTelemetry(carIdx)) || context.telemetry,
          race: context.race.getSnapshot(),
          strategy: analysis?.strategy.snapshot() ?? null,
        };
      },
      liveKeys: () => app.sessions.list().map((context) => context.key as string),
      playerCar: (sessionKey) => app.sessions.get(sessionKey)?.playerCar() ?? null,
      occupant: (sessionKey, carIdx) =>
        app.sessions.get(sessionKey)?.pipeline.cars.occupantId(carIdx) ?? null,
      viewOf: (userId) => app.sessionMembership.liveViewOf(userId),
      // The key holder's cars, as the routes would give them: an overlay reads no car data its holder may not see.
      carsOf: async (userId, sessionKey) => {
        const viewer = app.overlays.store.callerOf(userId) ?? { id: userId, groups: [] };
        const access = await sessionAccess(viewer, sessionKey, {
          config: app.config,
          carsFor: (user, key) => app.dao.userSessions.carsFor(user, key),
          liveViewOf: (user) => app.sessionMembership.liveViewOf(user),
        });
        return carList(access.cars);
      },
      staticRoots: [PUBLIC_DIR],
    },
  );
  app.sessions.onChange((reason, context) => app.overlays.notify(reason, context.key));

  return app.overlays;
}
