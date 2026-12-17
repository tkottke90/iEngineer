import type { Application } from 'express';
import { ClientRegistry } from './entities/client-registry.js';
import { IracingLinker } from './entities/iracing-linker.js';
import { liveSessionOf, SessionMembership } from './entities/session-membership.js';
import { LiveGate } from './entities/live-gate.js';
import { ClientCredentials } from './entities/client-credentials.js';
import { RedisConfigSchema } from './types/config.js';

/**
 * Desktop clients, the users they are registered to, the linker that ties their drivers' iRacing accounts to those
 * users (Docs/Specs/iracing-account-link.md), and who is bound to the live session (Docs/Specs/session-bindings.md).
 * The registry and the iRacing index load in `start`; the ingest and the pipeline feed the linker and the membership.
 * Needs `app.redis`, `app.persistence` and `app.dao`; the live session is read from `app.telemetry` when asked.
 */
export function setupClients(app: Application) {
  const logger = app.logger.createChildLogger('clients');
  const { keyPrefix } = app.config.getSection('redis', RedisConfigSchema);
  app.clients = new ClientRegistry(app.dao.clients, logger);
  // Each registered client's own Redis user (Docs/Specs/client-redis-credentials.md), rebuilt in `start`.
  app.clientCredentials = new ClientCredentials({
    redis: app.redis.command,
    hashes: () => app.dao.clients.findAllWithHashes(),
    logger: logger.createChildLogger('client-credentials')
  });
  app.sessionMembership = new SessionMembership({
    redis: app.redis.command,
    keyPrefix,
    owners: app.clients,
    persist: (record) => app.persistence.enqueue(record),
    live: () => liveSessionOf(app.telemetry?.sessionKey ?? null),
    iracingAccounts: async () =>
      (await app.dao.users.findAll())
        .filter((u) => u.iracing_id !== null)
        .map((u) => ({ userId: u.id, iracingId: u.iracing_id as string })),
    logger: logger.createChildLogger('session-members'),
  });
  app.iracingLinker = new IracingLinker(app.clients, app.dao.users, logger, app.sessionMembership);
}

/**
 * Who may watch the live session (Docs/Specs/session-bindings.md §5). Needs `app.channels` and the membership; the
 * player car is read from the live telemetry and race state when asked. Listens for members leaving in `start`.
 */
export function setupLiveGate(app: Application) {
  const { keyPrefix } = app.config.getSection('redis', RedisConfigSchema);
  app.liveGate = new LiveGate({
    config: app.config,
    membership: app.sessionMembership,
    playerCar: () =>
      app.telemetry.sessionInfo?.player_car_idx ?? app.race.getSnapshot().session?.playerCarIdx ?? null,
    channels: app.channels,
    subscriber: app.redis.duplicate('session-members'),
    keyPrefix,
    logger: app.logger.createChildLogger('live-gate')
  });
}
