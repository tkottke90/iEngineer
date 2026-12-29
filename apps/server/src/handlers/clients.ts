import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { desktopUserOf } from '../entities/desktop-auth.js';
import { clientRedisUrlOf } from '../config.js';
import { issue, usernameOf } from '../entities/client-credentials.js';
import { ZodParamValidator } from '../middleware/validation.js';
import { HTTPError } from '../errors/http.js';
import {
  CLIENT_VERSION_HEADER,
  REGISTRATION_HEADER,
  SERVER_VERSION,
  cleanVersion,
  isCompatibleClient,
} from '../version.js';

export interface ClientsRouterDeps {
  requireDesktopUser: RequestHandler;
}

// The Tauri client's id is a UUID v4. A replay publishes as `replay-<uuid>`, which never matches, so a replay can
// never be registered (Docs/Specs/iracing-account-link.md §1).
const ClientParams = z.object({ clientId: z.uuid() });

/** The client is on another major than the server: it gets no credentials and is not registered. */
export class VersionMismatchError extends HTTPError {
  override readonly expose = true;
  constructor(clientVersion: string | undefined) {
    super(
      `This app (${clientVersion ?? 'unknown version'}) and the server (${SERVER_VERSION}) are on different major versions`,
      409,
    );
    this.name = 'VersionMismatchError';
    this.metadata = {
      code: 'version_mismatch',
      serverVersion: SERVER_VERSION,
      clientVersion: clientVersion ?? null,
    };
  }
}

/** The user removed this client on the web, and this registration is not a person signing in. */
export class ClientRemovedError extends HTTPError {
  override readonly expose = true;
  constructor() {
    super(
      'This PC was removed from your account. Sign in again to add it back (older apps must be updated first).',
      409,
    );
    this.name = 'ClientRemovedError';
    this.metadata = { code: 'client_removed' };
  }
}

/** Registers desktop clients to the user signed in on them (Docs/Specs/contracts/desktop-identity.md). */
export function createClientsRouter({ requireDesktopUser }: ClientsRouterDeps) {
  const router = Router();
  router.use(requireDesktopUser);

  // Each registration gives the client a fresh Redis password (Docs/Specs/client-redis-credentials.md): its hash is
  // stored first, so a failed ACL command is repaired by the next rebuild.
  router.put('/:clientId', ZodParamValidator(ClientParams), async (req, res) => {
    const header = req.headers[CLIENT_VERSION_HEADER.toLowerCase()];
    const clientVersion = Array.isArray(header) ? header[0] : header;
    if (!isCompatibleClient(clientVersion)) throw new VersionMismatchError(clientVersion);
    const user = desktopUserOf(res);
    const clientId = String(req.params.clientId);
    const signingIn = req.headers[REGISTRATION_HEADER.toLowerCase()] === 'sign-in';
    if (!signingIn && (await req.app.clients.isRemoved(clientId, user.id)))
      throw new ClientRemovedError();
    const url = clientRedisUrlOf(req.app.config);
    const fresh = url ? issue() : null;
    await req.app.clients.register(
      clientId,
      user.id,
      fresh?.hash ?? null,
      cleanVersion(clientVersion),
    );
    if (signingIn) await req.app.clients.clearRemoval(clientId, user.id);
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
