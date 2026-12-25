import type { Application } from 'express';
import { CameraService } from './entities/camera-service.js';
import { ClientLastSeen } from './entities/client-last-seen.js';

/**
 * Attaches camera control. Every change (presence, a command's outcome) pushes the dashboard at once, and each poll's
 * clients are recorded as seen (Docs/Specs/preferences.md §1). Needs `app.dashboard` and `app.dao`.
 */
export function setupCamera(app: Application) {
  const lastSeen = new ClientLastSeen(
    app.dao.clients,
    app.logger.createChildLogger('client-last-seen'),
  );
  app.clientLastSeen = lastSeen;

  const camera = new CameraService(
    app.redis.command,
    app.redis.duplicate('camera-ack'),
    app.logger.createChildLogger('camera'),
    {
      onChange: () => {
        app.dashboard.notify('camera');
        app.obs?.presenceChanged();
      },
      onSeen: (clientIds, at) => lastSeen.seen(clientIds, at),
    },
  );

  app.camera = camera;

  return camera;
}
