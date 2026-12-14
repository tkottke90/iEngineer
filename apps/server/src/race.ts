import type { Application } from 'express';
import { createChangeNotifier } from './entities/change-notifier.js';
import type { ChangeReason } from './entities/analysis-pipeline.js';

export const RACE_CHANNEL = 'race';

export interface RaceFeed {
  notify: (reason: ChangeReason) => void;
  stop: () => void;
}

/**
 * Attaches `app.raceFeed`: pipeline changes become `race:update` pushes of the field-wide race state to the channel's
 * subscribers, live telemetry coalesced to one push per 200 ms, a heartbeat every second, and nothing sent while
 * nobody is subscribed. Needs `app.channels`, `app.pipeline` and `app.race`.
 */
export function setupRace(app: Application): RaceFeed {
  const feed = createChangeNotifier(() => {
    if (app.channels.subscriberCount(RACE_CHANNEL) === 0) return;
    app.channels.publish(RACE_CHANNEL, { type: 'race:update', details: { ...app.race.getSnapshot() } });
  });

  app.pipeline.onChange((reason) => feed.notify(reason));
  app.raceFeed = feed;

  return feed;
}
