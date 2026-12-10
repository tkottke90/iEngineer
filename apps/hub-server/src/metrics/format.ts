import type { MetricDefinition } from './types.js';

/** m:ss.mmm for a lap time. */
function lapTime(s: number): string {
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(3).padStart(6, '0')}`;
}

/** A metric value for display: lap times as m:ss.mmm, durations in seconds, the rest to 2 places. */
export function formatValue(def: MetricDefinition, value: number | null): string {
  if (value === null) return 'no data';
  if (def.aggregation === 'count') return String(value);
  // A spread of lap times is a duration, not a lap time: 0.284 s, never 0:00.284.
  if (def.aggregation === 'stddev' && def.field === 'lap_time') return `${value.toFixed(3)} s`;
  if (def.source === 'laps' && def.field === 'lap_time') return lapTime(value);
  if (def.field === 'duration' || def.field === 'duration_s') return `${value.toFixed(1)} s`;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}
