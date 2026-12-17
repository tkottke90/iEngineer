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

/** One live session to sample: its store, and who drives the player car (for the sample's driver). */
export interface SampleSource {
  telemetry: TelemetryStore;
  driverId: (carIdx: number) => string | null;
}

/**
 * Sample every live session at `hz` (provisional default 1 Hz), each sample with its player car's driver. A session is
 * sampled once per live frame (its own `lastTs`). Returns a stop function.
 */
export function startSampler(
  read: () => readonly SampleSource[],
  sink: (s: TelemetrySample) => void,
  hz: number,
): () => void {
  const lastTs = new Map<string, number>();
  const timer = setInterval(
    () => {
      const seen = new Set<string>();
      for (const source of read()) {
        const sample = buildSample(source.telemetry);
        if (!sample) continue;
        seen.add(sample.sessionKey);
        if (sample.ts === lastTs.get(sample.sessionKey)) continue;
        lastTs.set(sample.sessionKey, sample.ts);
        const carIdx = source.telemetry.live?.playerCarIdx;
        sink({ ...sample, driverId: carIdx == null ? null : source.driverId(carIdx) });
      }
      for (const key of lastTs.keys()) if (!seen.has(key)) lastTs.delete(key);
    },
    Math.max(50, Math.round(1000 / hz)),
  );
  timer.unref?.();
  return () => clearInterval(timer);
}
