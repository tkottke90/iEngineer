import type { ChangeReason } from './analysis-pipeline.js';

export interface ChangeNotifierOptions {
  minIntervalMs?: number;
  heartbeatMs?: number;
}

/**
 * Coalesce pipeline changes into at most one push per `minIntervalMs` (60 Hz telemetry would otherwise mean 60
 * pushes/s per browser). Boundary changes (laps, pit stops, session, connection, camera) push immediately. A heartbeat
 * keeps freshness/stale indicators moving when no data arrives.
 *
 * A port of the hub's `createDashboardNotifier` (`realtime/channels.ts`). Consumers of `AnalysisPipeline.onChange`
 * that push to browsers wrap their push in one of these.
 */
export function createChangeNotifier(
  fire: () => void,
  opts: ChangeNotifierOptions = {},
): { notify: (reason: ChangeReason) => void; stop: () => void } {
  const minIntervalMs = opts.minIntervalMs ?? 200;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    last = Date.now();
    fire();
  };
  const heartbeat = setInterval(() => {
    if (Date.now() - last >= (opts.heartbeatMs ?? 1000)) run();
  }, opts.heartbeatMs ?? 1000);
  heartbeat.unref?.();

  return {
    notify(reason) {
      if (reason !== 'live' && reason !== 'session') return run();
      if (timer) return;
      timer = setTimeout(run, Math.max(0, minIntervalMs - (Date.now() - last)));
    },
    stop() {
      clearInterval(heartbeat);
      if (timer) clearTimeout(timer);
    },
  };
}
