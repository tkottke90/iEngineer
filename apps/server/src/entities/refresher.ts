// Ported from apps/hub-server/src/explorer/refresher.ts (Docs/Specs/server-explorer-feed.md). The logger is injected.
import type { NamespacedLogger } from '@tkottke90/logger';
import type { ChangeReason } from './analysis-pipeline.js';

export interface RefresherOptions {
  /** One rebuild of the live session (and the publish after it). */
  run: () => Promise<void>;
  /** At most one rebuild per this long, however many changes arrive. */
  minIntervalMs?: number;
  /** At least one per this long while running, so gaps and the open stint keep moving. */
  periodicMs?: number;
  /** The changes that trigger a rebuild. Defaults to laps, pit stops and session changes. */
  triggers?: ReadonlySet<ChangeReason>;
  /** Changes that may rebuild sooner than `minIntervalMs` (a camera cut), and how soon. */
  fast?: { reasons: ReadonlySet<ChangeReason>; intervalMs: number };
  /** Names the consumer in the failure log. */
  label?: string;
  /** Where a failed run is logged; silent without one. */
  logger?: NamespacedLogger;
}

export const DEFAULT_TRIGGERS: ReadonlySet<ChangeReason> = new Set([
  'lap',
  'pit_stop',
  'session',
  'session_event',
]);

/**
 * Coalesces pipeline changes into rate-limited rebuilds. Telemetry frames
 * (`live`) never trigger one; laps, pit stops and session changes do, and a
 * periodic tick covers everything between them.
 */
export function createRefresher(opts: RefresherOptions): {
  notify: (reason: ChangeReason) => void;
  stop: () => void;
} {
  const minIntervalMs = opts.minIntervalMs ?? 5_000;
  const periodicMs = opts.periodicMs ?? 10_000;
  let lastRun = 0;
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerDue = 0;
  let stopped = false;
  const triggers = opts.triggers ?? DEFAULT_TRIGGERS;
  const label = opts.label ?? 'explorer';

  const fire = async (): Promise<void> => {
    timer = null;
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    lastRun = Date.now();
    try {
      await opts.run();
    } catch (err) {
      opts.logger?.warn(`[${label}] refresh failed`, { error: String(err) });
    } finally {
      running = false;
      if (again && !stopped) {
        again = false;
        schedule();
      }
    }
  };

  // One pending rebuild at a time; a request that is due sooner replaces a later one.
  const schedule = (intervalMs = minIntervalMs): void => {
    if (stopped) return;
    const due = Math.max(Date.now(), lastRun + intervalMs);
    if (timer) {
      if (due >= timerDue) return;
      clearTimeout(timer);
    }
    timerDue = due;
    timer = setTimeout(() => void fire(), Math.max(0, due - Date.now()));
    timer.unref?.();
  };

  const periodic = setInterval(
    () => {
      if (Date.now() - lastRun >= periodicMs) schedule();
    },
    Math.max(1, Math.min(periodicMs, 1_000)),
  );
  periodic.unref?.();

  return {
    notify(reason) {
      if (opts.fast?.reasons.has(reason)) schedule(opts.fast.intervalMs);
      else if (triggers.has(reason)) schedule();
    },
    stop() {
      stopped = true;
      clearInterval(periodic);
      if (timer) clearTimeout(timer);
    },
  };
}
