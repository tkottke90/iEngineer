import { Router } from 'express';
import { getHealth } from '../handlers/health.js';
import { v1_Router } from './v1/index.js';
import { requestLogger } from '../middleware/route_logger.js';

export const apiRouter = Router();

apiRouter.use(requestLogger);

apiRouter.use('/v1', v1_Router);
apiRouter.get('/health', getHealth);

apiRouter.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});
