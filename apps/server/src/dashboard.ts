import type { Application } from 'express';
import type { DashboardDTO } from '@iracing-engineer/types';
import { createChangeNotifier } from './entities/change-notifier.js';
import type { ChangeReason } from './entities/analysis-pipeline.js';
import { buildDashboard } from './utils/dashboard.utils.js';

export const DASHBOARD_CHANNEL = 'dashboard';

export interface DashboardFeed {
  notify: (reason: ChangeReason) => void;
  stop: () => void;
}

/** The dashboard snapshot from in-memory state; never PostgreSQL or Redis (Docs/Specs/contracts/browser-feed.md). */
export function currentDashboard(app: Application, now = Date.now()): DashboardDTO {
  return buildDashboard({
    now,
    telemetry: app.telemetry,
    race: app.race.getSnapshot(),
    strategy: app.pipeline.strategy.snapshot(now),
    presences: app.camera.getPresences(),
    lastCommand: app.camera.getLastCommand(),
    redisReady: app.redis.ready(),
    persistence: app.persistence.stats()
  });
}

/**
 * Attaches `app.dashboard`: pipeline and camera changes become `dashboard:update` pushes to the channel's
 * subscribers, live telemetry coalesced to one push per 200 ms, a heartbeat every second, and nothing built while
 * nobody is subscribed. Needs `app.channels` and `app.pipeline`; `app.camera` is read at push time.
 */
export function setupDashboard(app: Application): DashboardFeed {
  const feed = createChangeNotifier(() => {
    if (app.channels.subscriberCount(DASHBOARD_CHANNEL) === 0) return;
    app.channels.publish(DASHBOARD_CHANNEL, { type: 'dashboard:update', details: currentDashboard(app) });
  });

  app.pipeline.onChange((reason) => feed.notify(reason));
  app.dashboard = feed;

  return feed;
}
