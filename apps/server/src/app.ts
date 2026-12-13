import path from 'node:path';
import express, { type Application, type ErrorRequestHandler } from 'express';
import { apiRouter } from './routes/index.js';
import { configureFromSchema, LoggerConfigSchema } from '@tkottke90/logger';
import { loadConfig } from '@tkottke90/config-manager';
import ConfigSchema, { ApiConfig } from './types/config.js';
import http from 'http';
import { setupWebSockets } from './websockets.js';
import { EventsRouter } from './events/index.js';
import cookieParser from 'cookie-parser';
import { setupAuth } from './entities/auth-strategies.js';
import { setupDatabase } from './database.js';
import { setupDao } from './dao/index.js';
import { config } from 'dotenv';

const APP_NAME = 'iEngineer-Server';

// backend/public, resolved relative to src/ (tsx) or dist/ (compiled)
const publicDir = path.resolve(import.meta.dirname, '..', 'public');

export async function createApp() {
  const app = express();
  const server = http.createServer(app);
  
  setupConfig(app);
  setupLogger(app);
  setupDatabase(app);
  setupDao(app);
  await setupAuth(app);
  
  const wss = setupWebSockets(app, server);

  wss.use(EventsRouter)

  app.use(express.json());
  app.use('/api', apiRouter);
  app.use(express.static(publicDir));
  app.use(cookieParser());

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  };


  app.use(onError);

  app.disable('x-powered-by');

  return {
    app,
    start: () => {
      server.listen(3000, () => {
        const { port, host } = app.config.getSection('api', ApiConfig);

        app.logger.info(`Http Server Started, listening for requests at http://${host}:${port}`);
        app.logger.info(`Websocket Server Started, listening for clients on http://${host}:${port}/ws`)
      });
    }
  }
}

/**
 * Sets up and attaches the config service to the application
 * @param app
 */
function setupConfig(app: Application) {
  config();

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
