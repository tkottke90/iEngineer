import type { TelemetryStore } from '../entities/telemetry-store.js';
import type { TelemetrySample } from '../types/persist-records.js';

/** Live data older than this is not sampled (avoids persisting a frozen frame). */
const MAX_SAMPLE_AGE_MS = 2_000;

/**
 * Build one persisted sample from the latest frames, or null when there is
 * no session or the data is stale. Realtime analysis runs at full rate; only
 * the persisted history is downsampled.
 */
export function buildSample(state: TelemetryStore, now = Date.now()): TelemetrySample | null {
  const { sessionKey, live, liveReceivedAt, session } = state;
  if (!sessionKey || !live || liveReceivedAt === null) return null;
  if (now - liveReceivedAt > MAX_SAMPLE_AGE_MS) return null;
  return {
    sessionKey,
    driverId: null,
    ts: live.ts,
    sessionTime: live.sessionTime,
    lap: live.lap,
    lapDistPct: live.lapDistPct,
    speed: live.speed,
    gear: live.gear,
    rpm: live.rpm,
    throttle: live.throttle,
    brake: live.brake,
    fuelLevel: session?.fuelLevel ?? null,
    onPitRoad: live.onPitRoad,
  };
}

/** Sample at `hz` (provisional default 1 Hz). Returns a stop function. */
export function startSampler(
  read: () => TelemetryStore,
  sink: (s: TelemetrySample) => void,
  hz: number,
): () => void {
  let lastTs: number | null = null;
  const timer = setInterval(
    () => {
      const sample = buildSample(read());
      if (sample && sample.ts !== lastTs) {
        lastTs = sample.ts;
        sink(sample);
      }
    },
    Math.max(50, Math.round(1000 / hz)),
  );
  timer.unref?.();
  return () => clearInterval(timer);
}
