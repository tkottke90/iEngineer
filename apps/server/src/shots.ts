import type { Application } from 'express';
import { ShotService } from './entities/shot-service.js';

/** The room a user's sockets join for `shots:changed`. */
export const shotsRoom = (userId: number): string => `shots:${userId}`;

/** Attaches shots. Needs `app.dao`, `app.obs` and `app.camera`; `app.channels` is read when a push is sent. */
export function setupShots(app: Application) {
  const logger = app.logger.createChildLogger('shots');
  const shots = new ShotService({
    dao: app.dao.shots,
    obs: app.obs,
    camera: app.camera,
    logger,
    onManual: (userId) => app.triggers?.manual(userId),
    onChange: (userId) => {
      app.triggers?.shotsChanged(userId);
      const room = shotsRoom(userId);
      if (!app.channels?.subscriberCount(room)) return;
      shots
        .view(userId)
        .then((view) => app.channels.publish(room, { type: 'shots:changed', details: { ...view } }))
        .catch((err: unknown) => logger.warn('Pushing shots failed', { error: String(err) }));
    },
  });
  app.shots = shots;
  return shots;
}
