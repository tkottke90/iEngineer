import { defineChannel, publish } from 'hono-preact';
import type { ChangeReason } from '../pipeline/hub-pipeline.js';

/**
 * Signal channel for the dashboard live loader: a publish makes every
 * connected dashboard re-run its loader against in-memory state.
 */
export const dashboardChannel = defineChannel('dashboard')<void>();

/** Signal channel for the session explorer: pushed after each cache rebuild. */
export const explorerChannel = defineChannel('explorer')<void>();

/**
 * Coalesce pipeline changes into at most one push per `minIntervalMs`
 * (60 Hz telemetry would otherwise mean 60 pushes/s per browser). Boundary
 * changes (laps, pit stops, session, connection, camera) push immediately. A
 * heartbeat keeps freshness/stale indicators moving when no data arrives.
 */
export function createDashboardNotifier(
  fire: () => void,
  opts: { minIntervalMs?: number; heartbeatMs?: number } = {},
): { notify: (reason: ChangeReason | 'camera') => void; stop: () => void } {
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

export function publishDashboard(): void {
  publish(dashboardChannel.key());
}

export function publishExplorer(): void {
  publish(explorerChannel.key());
}
