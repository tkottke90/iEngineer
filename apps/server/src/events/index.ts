import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { createCameraEvents } from './camera.js';
import { createLiveEvents, createLiveFeedEvents } from './live.js';

export function createEventsRouter(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('camera', createCameraEvents(app));
  router.use('dashboard', createLiveFeedEvents(app, 'dashboard'));
  router.use('explorer', createLiveFeedEvents(app, 'explorer'));
  // The Data Explorer's live results (Docs/Specs/live-session-charts.md §2).
  router.use('explore', createLiveFeedEvents(app, 'explore'));
  router.use('race', createLiveFeedEvents(app, 'race'));
  router.use('events', createLiveFeedEvents(app, 'events'));
  router.use('live', createLiveEvents(app));

  return router;
}
