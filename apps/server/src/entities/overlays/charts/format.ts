// How a line graph writes a metric's values (Docs/Specs/overlay-line-chart.md). The unit is the field's, but a count or
// a spread of lap times is not itself a lap time.
import { unitFor } from '@iracing-engineer/types';
import type { MetricDefinition } from '../../../types/metrics.js';
import { duration, laptime } from '../browser/filters.js';

export interface ValueFormat {
  format: (v: number) => string;
  minPad: number;
  /** The values are lap times, so lower is faster. */
  faster: boolean;
}

export function valueFormat(def: MetricDefinition): ValueFormat {
  const plain = { minPad: 0.25, faster: false };
  if (def.aggregation === 'count') return { ...plain, format: (v) => String(Math.round(v)) };
  const unit = unitFor(def.source, def.field);
  const total = def.aggregation === 'sum' || def.cumulative === true;
  const spread = def.aggregation === 'stddev';
  if (def.field === 'lap_time' && !total && !spread) {
    return { format: laptime, minPad: 0.25, faster: true };
  }
  if (unit === 's') {
    if (total || (def.source === 'stints' && !spread)) return { ...plain, format: duration };
    return { ...plain, format: (v) => `${v.toFixed(2)} s` };
  }
  if (unit === 'L') return { ...plain, format: (v) => `${v.toFixed(2)} L` };
  if (unit === 'm/s') return { ...plain, format: (v) => `${Math.round(v * 3.6)} km/h` };
  return { ...plain, minPad: 0.05, format: (v) => String(Math.round(v * 100) / 100) };
}
