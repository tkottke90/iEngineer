import type { Application } from 'express';
import { ClientRegistry } from './entities/client-registry.js';

/** Desktop clients and the users they are registered to (Docs/Specs/iracing-account-link.md). Loaded in `start`. */
export function setupClients(app: Application) {
  app.clients = new ClientRegistry(app.dao.clients, app.logger.createChildLogger('clients'));
}
