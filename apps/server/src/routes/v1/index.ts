import { Router } from 'express';
import { AuthRouter } from '../../handlers/auth.js';
  
export const v1_Router = Router();

v1_Router.use('/auth', AuthRouter);