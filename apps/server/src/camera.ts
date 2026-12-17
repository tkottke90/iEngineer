import type { Application } from 'express';
import { CameraService } from './entities/camera-service.js';

/** Attaches camera control. Every change (presence, a command's outcome) pushes the dashboard at once. Needs `app.dashboard`. */
export function setupCamera(app: Application) {
  const camera = new CameraService(
    app.redis.command,
    app.redis.duplicate('camera-ack'),
    app.logger.createChildLogger('camera'),
    {
      sessionInfo: () => app.sessions.oldest()?.telemetry.sessionInfo ?? null,
      onChange: () => app.dashboard.notify('camera')
    }
  );

  app.camera = camera;

  return camera;
}
