import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Viewers } from '@iracing-engineer/types';
import { z } from 'zod';
import type { User } from '../dao/users.dao.js';
import { accountFieldsOf, shownNameOf } from '../dto/users.dto.js';
import { HTTPError } from '../errors/http.js';
import { ZodParamValidator } from '../middleware/validation.js';
import { PreferencesPatchSchema } from '../utils/preferences.utils.js';
import { parseBody } from './overlay-editor.js';

export interface UsersRouterDeps {
  requireUser: RequestHandler;
}

/** Nothing is pending to accept. */
class NothingPendingError extends HTTPError {
  override readonly expose = true;
  constructor() {
    super('There is no iRacing account waiting to be linked', 409);
    this.name = 'NothingPendingError';
    this.metadata = { code: 'nothing_pending' };
  }
}

/** A chosen name (Docs/Specs/preferences.md §1): trimmed, 1 to 64 characters, no control characters; null clears it. */
const RenameSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'A name needs at least one character')
    .max(64, 'A name is at most 64 characters')
    .refine((name) => !/[\u0000-\u001f\u007f]/.test(name), 'A name cannot hold control characters')
    .nullable(),
});

const ClientParams = z.object({ clientId: z.uuid() });

/**
 * `/api/v1/users`, signed-in users only: everyone who has signed in, by name, for sharing overlays and styles
 * (Docs/Specs/overlay-ownership.md). Only ids and display names: identity claims are never stored.
 */
export function createUsersRouter({ requireUser }: UsersRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', async (req, res) => {
    const users: Viewers['users'] = (await req.app.dao.users.findAll())
      .map((u) => ({ id: u.id, displayName: shownNameOf(u) }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id - b.id);
    res.json({ users });
  });

  // The caller's account: each change answers the caller's updated user. The claims are not to hand here, so the
  // sign-in name comes from the request's user.
  const answer = (req: Request, res: Response, user: User | null) => {
    if (!user) throw new HTTPError('No such user', 404);
    res.json({ ...req.user, ...accountFieldsOf(user, req.user!.signInName) });
  };

  // The name others see (Docs/Specs/preferences.md §1).
  router.patch('/me', async (req, res) => {
    const { displayName } = parseBody(RenameSchema, req);
    const user = await req.app.dao.users.setChosenName(req.user!.id, displayName);
    // Overlays and styles cache their owners' and viewers' names.
    if (user) req.app.overlays?.renameUser(user.id, shownNameOf(user));
    answer(req, res, user);
  });

  router.patch('/me/preferences', async (req, res) => {
    const patch = parseBody(PreferencesPatchSchema, req);
    answer(req, res, await req.app.dao.users.updatePreferences(req.user!.id, patch));
  });

  // The caller's desktop clients (Docs/Specs/preferences.md §1): connected is whether its camera presence is current.
  router.get('/me/clients', async (req, res) => {
    const connected = new Set(req.app.camera.getPresences().map((p) => p.clientId));
    const rows = await req.app.dao.clients.findByUser(req.user!.id);
    res.json({
      clients: rows.map((c) => ({
        clientId: c.clientId,
        registeredAt: c.registeredAt,
        lastSeenAt: c.lastSeenAt,
        connected: connected.has(c.clientId),
        clientVersion: c.clientVersion,
      })),
    });
  });

  // The registration goes, then its Redis user. Unlike the desktop route, the removal is remembered, or the running app
  // would register itself again as soon as its connection dropped.
  router.delete('/me/clients/:clientId', ZodParamValidator(ClientParams), async (req, res) => {
    const clientId = String(req.params.clientId);
    if (!(await req.app.clients.remove(clientId, req.user!.id)))
      throw new HTTPError('No such client', 404);
    await req.app.clientCredentials.revoke(clientId);
    res.status(204).end();
  });

  // The caller's iRacing account (Docs/Specs/iracing-account-link.md §5).

  router.post('/me/iracing/accept', async (req, res) => {
    const result = await req.app.dao.users.acceptIracing(req.user!.id);
    if (!result) throw new NothingPendingError();
    // The live session follows the bindings the account change made (Docs/Specs/session-bindings.md §3).
    const membership = req.app.sessionMembership;
    await membership?.onIracingChange(req.user!.id, result.before, result.user.iracing_id);
    if (result.displaced)
      await membership?.onIracingChange(result.displaced.userId, result.displaced.iracingId, null);
    answer(req, res, result.user);
  });

  router.delete('/me/iracing', async (req, res) => {
    const result = await req.app.dao.users.unlinkIracing(req.user!.id);
    if (result) req.app.sessionMembership?.forgetIracing(req.user!.id, result.before);
    answer(req, res, result?.user ?? null);
  });

  router.delete('/me/iracing/pending', async (req, res) => {
    answer(req, res, await req.app.dao.users.dismissIracing(req.user!.id));
  });

  return router;
}
