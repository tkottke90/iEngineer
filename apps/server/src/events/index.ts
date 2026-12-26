import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { createCameraEvents } from './camera.js';
import { createObsEvents } from './obs.js';
import { createShotEvents } from './shots.js';
import { createTriggerEvents } from './triggers.js';
import { createLiveEvents, createLiveFeedEvents } from './live.js';
import { createScheduleEvents } from './schedule.js';

export function createEventsRouter(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('camera', createCameraEvents(app));
  router.use('obs', createObsEvents(app));
  router.use('shots', createShotEvents(app));
  router.use('triggers', createTriggerEvents(app));
  router.use('dashboard', createLiveFeedEvents(app, 'dashboard'));
  // The Data Explorer's live results (Docs/Specs/live-session-charts.md §2).
  router.use('explore', createLiveFeedEvents(app, 'explore'));
  router.use('race', createLiveFeedEvents(app, 'race'));
  router.use('events', createLiveFeedEvents(app, 'events'));
  router.use('live', createLiveEvents(app));
  // A schedule's live room (Docs/Specs/schedule-undo-live.md §2).
  router.use('schedule', createScheduleEvents(app));

  return router;
}
