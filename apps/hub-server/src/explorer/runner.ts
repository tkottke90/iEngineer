import { getTelemetryState } from '../state/telemetry-store.js';
import { publishExplorer } from '../realtime/channels.js';
import { logger } from '../logger.js';
import { refreshSession } from './cache.js';
import { closeExplorerPool, getExplorerPool } from './pool.js';
import { createRefresher } from './refresher.js';

/**
 * Keep the live session's snapshot fresh and tell connected explorers. A session
 * that has just ended is read once more, in full, so its last tick is not lost.
 */
export function startExplorer(): {
  notify: ReturnType<typeof createRefresher>['notify'];
  stop: () => Promise<void>;
} {
  let previous: string | null = null;
  const refresher = createRefresher({
    run: async () => {
      const pool = getExplorerPool();
      const key = getTelemetryState().sessionKey;
      if (previous && previous !== key) {
        await refreshSession(pool, previous, false).catch((err) =>
          logger.warn('[explorer] final read of the ended session failed', { error: String(err) }),
        );
      }
      previous = key;
      if (key) await refreshSession(pool, key, true);
      try {
        publishExplorer();
      } catch (err) {
        logger.warn('[explorer] publish failed', { error: String(err) });
      }
    },
  });
  return {
    notify: refresher.notify,
    stop: async () => {
      refresher.stop();
      await closeExplorerPool().catch(() => {});
    },
  };
}
