import { Router, type RequestHandler } from 'express';
import type { AppConfig } from '@iracing-engineer/types';
import { publicUrlOf } from '../config.js';

export interface AppRouterDeps {
  requireUser: RequestHandler;
}

/** `/api/v1/app`, signed-in users only: app-wide settings the browser needs (Docs/Specs/overlay-public-url-origin.md). */
export function createAppRouter({ requireUser }: AppRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', (req, res) => {
    const body: AppConfig = { publicUrl: publicUrlOf(req.app.config) };
    res.json(body);
  });

  return router;
}
