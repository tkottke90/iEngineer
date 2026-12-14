import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { createCameraEvents } from './camera.js';
import { createDashboardEvents } from './dashboard.js';
import { createExplorerEvents } from './explorer.js';
import { createRaceEvents } from './race.js';
import { createRaceEventsEvents } from './race-events.js';

export function createEventsRouter(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('camera', createCameraEvents(app.camera));
  router.use('dashboard', createDashboardEvents(app));
  router.use('explorer', createExplorerEvents(app));
  router.use('race', createRaceEvents(app));
  router.use('events', createRaceEventsEvents(app));

  return router;
}
