import { Router, type RequestHandler } from 'express';
import type { Viewers } from '@iracing-engineer/types';

export interface UsersRouterDeps {
  requireUser: RequestHandler;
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

  return router;
}
