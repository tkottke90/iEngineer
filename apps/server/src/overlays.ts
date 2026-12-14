import path from 'node:path';
import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { OverlayService } from './entities/overlays/overlay-service.js';
import { DatabaseConfigSchema } from './types/config.js';

// The server's public/ (src/../public or dist/../public), where an operator may put assets/wsu.style.css.
const PUBLIC_DIR = path.resolve(import.meta.dirname, '..', 'public');

/** Attaches overlays on a pool of their own. Nothing loads until `app.overlays.start()`. Needs telemetry and the pipeline. */
export function setupOverlays(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.overlays = new OverlayService(connectionUrl(database), app.logger.createChildLogger('overlays'), {
    inputs: () => ({
      telemetry: app.telemetry,
      race: app.race.getSnapshot(),
      strategy: app.pipeline.strategy.snapshot()
    }),
    sessionKey: () => app.telemetry.sessionKey ?? null,
    occupant: (carIdx) => app.pipeline.cars.occupantId(carIdx),
    staticRoots: [PUBLIC_DIR]
  });
  app.pipeline.onChange((reason) => app.overlays.notify(reason));

  return app.overlays;
}
