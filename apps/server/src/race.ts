import type { Application } from 'express';
import type { RaceState } from '@iracing-engineer/types';
import { createChangeNotifier } from './entities/change-notifier.js';
import type { ChangeReason } from './entities/analysis-pipeline.js';
import { playerCarOf, raceView, roomOf, type View } from './utils/live-view.utils.js';

export interface RaceFeed {
  notify: (reason: ChangeReason) => void;
  stop: () => void;
}

/** A view's race state: the field, with `hero` as the viewer's car (Docs/Specs/live-views.md §2). */
export function currentRace(app: Application, view: View): RaceState {
  const race = app.race.getSnapshot();
  return raceView(race, view, playerCarOf(app.telemetry.sessionInfo, race));
}

/**
 * Attaches `app.raceFeed`: pipeline changes become `race:update` pushes, built once per view with a subscriber and sent
 * to that view's room. Live telemetry is coalesced to one push per 200 ms, a heartbeat comes every second, and nothing
 * is sent while nobody watches. Needs `app.channels`, `app.pipeline`, `app.race` and `app.liveViewers`.
 */
export function setupRace(app: Application): RaceFeed {
  const logger = app.logger.createChildLogger('race-feed');
  const feed = createChangeNotifier(() => {
    for (const view of app.liveViewers.activeViews('race')) {
      try {
        app.channels.publish(roomOf('race', view), { type: 'race:update', details: { ...currentRace(app, view) } });
      } catch (err) {
        logger.warn('Building a race view failed', { ...view, error: String(err) });
      }
    }
  });

  app.pipeline.onChange((reason) => feed.notify(reason));
  app.raceFeed = feed;

  return feed;
}
