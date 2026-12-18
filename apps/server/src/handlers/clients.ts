import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { desktopUserOf } from '../entities/desktop-auth.js';
import { clientRedisUrlOf } from '../config.js';
import { issue, usernameOf } from '../entities/client-credentials.js';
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

  // Each registration gives the client a fresh Redis password (Docs/Specs/client-redis-credentials.md): its hash is
  // stored first, so a failed ACL command is repaired by the next rebuild.
  router.put('/:clientId', ZodParamValidator(ClientParams), async (req, res) => {
    const user = desktopUserOf(res);
    const clientId = String(req.params.clientId);
    const url = clientRedisUrlOf(req.app.config);
    const fresh = url ? issue() : null;
    await req.app.clients.register(clientId, user.id, fresh?.hash ?? null);
    if (fresh) await req.app.clientCredentials.apply(clientId, fresh.password);
    res.json({
      clientId,
      user: { displayName: user.displayName },
      redis:
        url && fresh ? { url, username: usernameOf(clientId), password: fresh.password } : null,
    });
  });

  router.delete('/:clientId', ZodParamValidator(ClientParams), async (req, res) => {
    const clientId = String(req.params.clientId);
    if (await req.app.clients.unregister(clientId, desktopUserOf(res).id)) {
      await req.app.clientCredentials.revoke(clientId);
    }
    res.status(204).end();
  });

  return router;
}
