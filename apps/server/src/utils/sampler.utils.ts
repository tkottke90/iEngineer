import type { TelemetryStore } from '../entities/telemetry-store.js';
import type { TelemetrySample } from '../types/persist-records.js';

/** Live data older than this is not sampled (avoids persisting a frozen frame). */
const MAX_SAMPLE_AGE_MS = 2_000;

/** The frames a car's sample is built from: its feeding client's, under its session's key. */
export type SampleFrames = Pick<
  TelemetryStore,
  'sessionKey' | 'live' | 'liveReceivedAt' | 'session'
>;

/**
 * Build one persisted sample of a car from its latest frames, or null when there is
 * no session or the data is stale. Realtime analysis runs at full rate; only
 * the persisted history is downsampled.
 */
export function buildSample(
  state: SampleFrames,
  carIdx: number,
  now = Date.now(),
): TelemetrySample | null {
  const { sessionKey, live, liveReceivedAt, session } = state;
  if (!sessionKey || !live || liveReceivedAt === null) return null;
  if (now - liveReceivedAt > MAX_SAMPLE_AGE_MS) return null;
  return {
    sessionKey,
    carIdx,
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

/** One analysed car of a live session to sample: its own frames, and who drives it (for the sample's driver). */
export interface SampleSource {
  telemetry: SampleFrames;
  carIdx: number;
  driverId: () => string | null;
}

/**
 * Sample every analysed car of every live session at `hz` (provisional default 1 Hz), each sample with the car's
 * driver (Docs/Specs/per-car-analysis.md §2). A car is sampled once per live frame (its own `lastTs`). Returns a stop
 * function.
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
        const sample = buildSample(source.telemetry, source.carIdx);
        if (!sample) continue;
        const key = `${sample.sessionKey}:${sample.carIdx}`;
        seen.add(key);
        if (sample.ts === lastTs.get(key)) continue;
        lastTs.set(key, sample.ts);
        sink({ ...sample, driverId: source.driverId() });
      }
      for (const key of lastTs.keys()) if (!seen.has(key)) lastTs.delete(key);
    },
    Math.max(50, Math.round(1000 / hz)),
  );
  timer.unref?.();
  return () => clearInterval(timer);
}
