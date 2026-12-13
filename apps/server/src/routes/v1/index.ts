import { Router } from 'express';
import { AuthRouter } from '../../handlers/auth.js';
import { PipelineRouter } from '../../handlers/pipeline.js';

export const v1_Router = Router();

v1_Router.use('/auth', AuthRouter);
// Read-only race data, unauthenticated as in the hub: overlays will read it without a login.
v1_Router.use(PipelineRouter);
