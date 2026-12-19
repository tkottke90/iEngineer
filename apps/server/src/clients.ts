import type { Application } from 'express';
import { ClientRegistry } from './entities/client-registry.js';
import { IracingLinker } from './entities/iracing-linker.js';
import { SessionMembership } from './entities/session-membership.js';
import { ClientCredentials } from './entities/client-credentials.js';
import { RedisConfigSchema } from './types/config.js';
import { SERVER_VERSION } from './version.js';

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
    logger: logger.createChildLogger('client-credentials'),
    version: {
      current: SERVER_VERSION,
      key: `${keyPrefix}:server-version`,
      clearHashes: () => app.dao.clients.clearRedisPasswordHashes(),
    },
  });
  app.sessionMembership = new SessionMembership({
    redis: app.redis.command,
    keyPrefix,
    owners: app.clients,
    persist: (record) => app.persistence.enqueue(record),
    liveSessions: () =>
      (app.sessions?.list() ?? []).map((context) => ({
        key: context.key as string,
        base: context.base as string,
      })),
    iracingAccounts: async () =>
      (await app.dao.users.findAll())
        .filter((u) => u.iracing_id !== null)
        .map((u) => ({ userId: u.id, iracingId: u.iracing_id as string })),
    logger: logger.createChildLogger('session-members'),
  });
  app.iracingLinker = new IracingLinker(app.clients, app.dao.users, logger, app.sessionMembership);
}
