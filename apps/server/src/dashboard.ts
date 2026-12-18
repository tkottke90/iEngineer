import type { Application } from 'express';
import type { DashboardDTO } from '@iracing-engineer/types';
import { createChangeNotifier } from './entities/change-notifier.js';
import type { ChangeReason } from './entities/analysis-pipeline.js';
import { contextOf, NO_RACE, NO_TELEMETRY } from './sessions.js';
import { dashboardView, roomOf, type View } from './utils/live-view.utils.js';

export interface DashboardFeed {
  notify: (reason: ChangeReason) => void;
  stop: () => void;
}

/**
 * A view's dashboard snapshot from in-memory state; never PostgreSQL or Redis (Docs/Specs/contracts/browser-feed.md,
 * Docs/Specs/live-views.md §2).
 */
export function currentDashboard(app: Application, view: View, now = Date.now()): DashboardDTO {
  const context = contextOf(app, view);
  const clients = app.sessionMembership.clientsIn(view.sessionKey, view.carIdx);
  // An analysed car's view reads that car's own telemetry and strategy (Docs/Specs/per-car-analysis.md §3).
  const analysis = context?.pipeline.analysisOf(view.carIdx) ?? null;
  return dashboardView(
    {
      now,
      telemetry:
        (analysis && context?.carTelemetry(view.carIdx)) || (context?.telemetry ?? NO_TELEMETRY),
      clients: app.sessions.clients,
      race: context?.race.getSnapshot() ?? NO_RACE,
      strategy: analysis?.strategy.snapshot(now) ?? null,
      // Camera control is per car: the view's own clients and their last command (Docs/Specs/live-views.md §3).
      presences: app.camera.getPresences().filter((p) => clients.includes(p.clientId)),
      lastCommand: app.camera.lastCommandOf(clients),
      redisReady: app.redis.ready(),
      persistence: app.persistence.stats(),
    },
    view,
    analysis !== null,
  );
}

/**
 * Attaches `app.dashboard`: pipeline and camera changes become `dashboard:update` pushes, built once per view with a
 * subscriber and sent to that view's room. Live telemetry is coalesced to one push per 200 ms, a heartbeat comes every
 * second, and nothing is built while nobody watches. Needs `app.channels`, `app.pipeline` and `app.liveViewers`;
 * `app.camera` is read at push time.
 */
export function setupDashboard(app: Application): DashboardFeed {
  const logger = app.logger.createChildLogger('dashboard');
  const feed = createChangeNotifier(() => {
    for (const view of app.liveViewers.activeViews('dashboard')) {
      try {
        app.channels.publish(roomOf('dashboard', view), {
          type: 'dashboard:update',
          details: { ...currentDashboard(app, view) },
        });
      } catch (err) {
        logger.warn('Building a dashboard view failed', { ...view, error: String(err) });
      }
    }
  });

  app.sessions.onChange((reason) => feed.notify(reason));
  app.dashboard = feed;

  return feed;
}
