import path from 'node:path';
import express, { type Application, type ErrorRequestHandler } from 'express';
import { apiRouter } from './routes/index.js';
import { configureFromSchema } from '@tkottke90/logger';
import {} from '@tkottke90/config-manager';

// backend/public, resolved relative to src/ (tsx) or dist/ (compiled)
const publicDir = path.resolve(import.meta.dirname, '..', 'public');

export function createApp() {
  const app = express();

  setupConfig(app)
  setupLogger(app);

  app.use(express.json());
  app.use('/api', apiRouter);
  app.use(express.static(publicDir));

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  };
  app.use(onError);

  return {
    app,
    start: () => {
      app.listen(3000, () => {
        app.logger.info('Server Started, listening for requests at http://localhost:3000');
      });
    }
  }
}


function setupLogger(app: Application) {
  app.logger = configureFromSchema('beamng-track', {
    name: 'app',
    level: process.env.LOG_LEVEL ?? 'info',
    format: process.env.LOG_FORMAT ?? 'json',
    console: {
      enabled: true
    }
  });
}

function setupConfig(app: Application) {
  app.config = 
}