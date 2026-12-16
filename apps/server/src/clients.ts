import type { Application } from 'express';
import { ClientRegistry } from './entities/client-registry.js';
import { IracingLinker } from './entities/iracing-linker.js';

/**
 * Desktop clients, the users they are registered to, and the linker that ties their drivers' iRacing accounts to those
 * users (Docs/Specs/iracing-account-link.md). The registry loads in `start`; the ingest calls the linker.
 */
export function setupClients(app: Application) {
  const logger = app.logger.createChildLogger('clients');
  app.clients = new ClientRegistry(app.dao.clients, logger);
  app.iracingLinker = new IracingLinker(app.clients, app.dao.users, logger);
}
