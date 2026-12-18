// Metric rules the server and the page share (Docs/Specs/metric-builder.md, contract Docs/Specs/contracts/metrics-api.md).

/** A metric's key in templates: `metrics.<slug>.<alias>`. */
export const METRIC_SLUG_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

/** The built-ins' slugs. A user's metric may not take one, so `metrics.<slug>` names one metric in an overlay. */
export const BUILTIN_SLUGS: readonly string[] = ['avg_lap', 'best_lap', 'stint_avg', 'pit_time'];

/** A template-safe key from a metric name: "Stint pace (valid)" becomes "stint_pace_valid". */
export function metricSlugFromName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  if (s === '') return 'metric';
  return /^[a-z]/.test(s) ? s : `m_${s}`.slice(0, 40);
}
