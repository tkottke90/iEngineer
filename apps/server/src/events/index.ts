import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { createCameraEvents } from './camera.js';
import { createDashboardEvents } from './dashboard.js';
import { createExplorerEvents } from './explorer.js';

export function createEventsRouter(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('camera', createCameraEvents(app.camera));
  router.use('dashboard', createDashboardEvents(app));
  router.use('explorer', createExplorerEvents(app));

  return router;
}
