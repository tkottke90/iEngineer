import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { createCameraEvents } from './camera.js';

export function createEventsRouter(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('camera', createCameraEvents(app.camera));

  return router;
}
