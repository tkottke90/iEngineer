import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { desktopUserOf } from '../entities/desktop-auth.js';
import { ZodParamValidator } from '../middleware/validation.js';

export interface ClientsRouterDeps {
  requireDesktopUser: RequestHandler;
}

// The Tauri client's id is a UUID v4. A replay publishes as `replay-<uuid>`, which never matches, so a replay can
// never be registered (Docs/Specs/iracing-account-link.md §1).
const ClientParams = z.object({ clientId: z.uuid() });

/** Registers desktop clients to the user signed in on them (Docs/Specs/contracts/desktop-identity.md). */
export function createClientsRouter({ requireDesktopUser }: ClientsRouterDeps) {
  const router = Router();
  router.use(requireDesktopUser);

  router.put('/:clientId', ZodParamValidator(ClientParams), async (req, res) => {
    const user = desktopUserOf(res);
    const clientId = String(req.params.clientId);
    await req.app.clients.register(clientId, user.id);
    res.json({ clientId, user: { displayName: user.displayName } });
  });

  router.delete('/:clientId', ZodParamValidator(ClientParams), async (req, res) => {
    await req.app.clients.unregister(String(req.params.clientId), desktopUserOf(res).id);
    res.status(204).end();
  });

  return router;
}
