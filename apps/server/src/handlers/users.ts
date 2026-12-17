import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Viewers } from '@iracing-engineer/types';
import type { User } from '../dao/users.dao.js';
import { iracingFieldsOf } from '../dto/users.dto.js';
import { HTTPError } from '../errors/http.js';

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

/**
 * `/api/v1/users`, signed-in users only: everyone who has signed in, by name, for sharing overlays and styles
 * (Docs/Specs/overlay-ownership.md). Only ids and display names: identity claims are never stored.
 */
export function createUsersRouter({ requireUser }: UsersRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', async (req, res) => {
    const users: Viewers['users'] = (await req.app.dao.users.findAll())
      .map((u) => ({ id: u.id, displayName: u.displayName }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id - b.id);
    res.json({ users });
  });

  // The caller's iRacing account (Docs/Specs/iracing-account-link.md §5). Each answers the caller's updated user.
  const answer = (req: Request, res: Response, user: User | null) => {
    if (!user) throw new HTTPError('No such user', 404);
    res.json({ ...req.user, ...iracingFieldsOf(user) });
  };

  router.post('/me/iracing/accept', async (req, res) => {
    const result = await req.app.dao.users.acceptIracing(req.user!.id);
    if (!result) throw new NothingPendingError();
    // The live session follows the bindings the account change made (Docs/Specs/session-bindings.md §3).
    const membership = req.app.sessionMembership;
    await membership?.onIracingChange(req.user!.id, result.before, result.user.iracing_id);
    if (result.displaced) await membership?.onIracingChange(result.displaced.userId, result.displaced.iracingId, null);
    answer(req, res, result.user);
  });

  router.delete('/me/iracing', async (req, res) => {
    const result = await req.app.dao.users.unlinkIracing(req.user!.id);
    if (result) await req.app.sessionMembership?.onIracingChange(req.user!.id, result.before, null);
    answer(req, res, result?.user ?? null);
  });

  router.delete('/me/iracing/pending', async (req, res) => {
    answer(req, res, await req.app.dao.users.dismissIracing(req.user!.id));
  });

  return router;
}
