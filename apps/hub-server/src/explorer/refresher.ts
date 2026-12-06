import type { ChangeReason } from '../pipeline/hub-pipeline.js';
import { logger } from '../logger.js';

export interface RefresherOptions {
  /** One rebuild of the live session (and the publish after it). */
  run: () => Promise<void>;
  /** At most one rebuild per this long, however many changes arrive. */
  minIntervalMs?: number;
  /** At least one per this long while running, so gaps and the open stint keep moving. */
  periodicMs?: number;
}

const TRIGGERS: ReadonlySet<ChangeReason> = new Set([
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
  let stopped = false;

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
      logger.warn('[explorer] refresh failed', { error: String(err) });
    } finally {
      running = false;
      if (again && !stopped) {
        again = false;
        schedule();
      }
    }
  };

  const schedule = (): void => {
    if (timer || stopped) return;
    timer = setTimeout(() => void fire(), Math.max(0, minIntervalMs - (Date.now() - lastRun)));
    timer.unref?.();
  };

  const periodic = setInterval(() => {
    if (Date.now() - lastRun >= periodicMs) schedule();
  }, Math.max(1, Math.min(periodicMs, 1_000)));
  periodic.unref?.();

  return {
    notify(reason) {
      if (TRIGGERS.has(reason)) schedule();
    },
    stop() {
      stopped = true;
      clearInterval(periodic);
      if (timer) clearTimeout(timer);
    },
  };
}
