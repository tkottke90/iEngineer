import type { Application } from 'express';
import { ObsService } from './entities/obs-service.js';
import { RedisConfigSchema } from './types/config.js';

/** The room a user's sockets join for `obs:changed`. */
export const obsRoom = (userId: number): string => `obs:${userId}`;

/** Attaches OBS control. Needs `app.clients` and `app.camera`; `app.channels` is read when a push is sent. */
export function setupObs(app: Application) {
  const { keyPrefix } = app.config.getSection('redis', RedisConfigSchema);
  const obs = new ObsService(
    app.redis.command,
    app.redis.duplicate('obs'),
    app.logger.createChildLogger('obs'),
    {
      keyPrefix,
      ownerOf: (clientId) => app.clients.ownerOf(clientId),
      clientsOf: (userId) => app.clients.clientsOf(userId),
      onlineIds: () => app.camera.getPresences().map((p) => p.clientId),
      onChange: (userId) =>
        app.channels?.publish(obsRoom(userId), {
          type: 'obs:changed',
          details: { ...obs.viewFor(userId) },
        }),
    },
  );
  app.obs = obs;
  return obs;
}
