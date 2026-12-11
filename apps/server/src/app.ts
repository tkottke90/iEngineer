import path from 'node:path';
import express, { type Application, type ErrorRequestHandler } from 'express';
import { apiRouter } from './routes/index.js';
import { configureFromSchema, LoggerConfigSchema } from '@tkottke90/logger';
import { loadConfig } from '@tkottke90/config-manager';
import ConfigSchema from './types/config.js';

const APP_NAME = 'iEngineer-Server';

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

/**
 * Sets up and attaches the config service to the application
 * @param app
 */
function setupConfig(app: Application) {
  app.config = loadConfig({
    appName: APP_NAME,
    schema: ConfigSchema,
    configDir: process.env.CONFIG_DIR ?? '../../.config-local',
  })
}

/**
 * Sets up the global logger and attaches it to the application
 * @param app 
 */
function setupLogger(app: Application) {
  app.logger = configureFromSchema(APP_NAME, app.config.getSection('logging', LoggerConfigSchema));
}