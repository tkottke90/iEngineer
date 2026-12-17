import path from 'node:path';
import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { OverlayService } from './entities/overlays/overlay-service.js';
import { DatabaseConfigSchema } from './types/config.js';
import { NO_RACE, NO_TELEMETRY } from './sessions.js';

// The server's public/ (src/../public or dist/../public), where an operator may put assets/wsu.style.css.
const PUBLIC_DIR = path.resolve(import.meta.dirname, '..', 'public');

/** Attaches overlays on a pool of their own. Nothing loads until `app.overlays.start()`. Needs `app.sessions`. */
export function setupOverlays(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.overlays = new OverlayService(connectionUrl(database), app.logger.createChildLogger('overlays'), {
    inputs: () => {
      const context = app.sessions.oldest();
      return {
        telemetry: context?.telemetry ?? NO_TELEMETRY,
        race: context?.race.getSnapshot() ?? NO_RACE,
        strategy: context?.pipeline.strategy.snapshot() ?? null
      };
    },
    sessionKey: () => app.sessions.oldest()?.key ?? null,
    occupant: (carIdx) => app.sessions.oldest()?.pipeline.cars.occupantId(carIdx) ?? null,
    staticRoots: [PUBLIC_DIR]
  });
  app.sessions.onChange((reason) => app.overlays.notify(reason));

  return app.overlays;
}
