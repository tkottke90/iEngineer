import { defineLoader } from 'hono-preact';
import { getMetricsPool } from '../../metrics/pool.js';
import { listSessions, type SessionSummary } from '../../metrics/queries.js';
import { listMetrics } from '../../metrics/store.js';
import type { MetricRow } from '../../metrics/types.js';
import { getTelemetryState } from '../../state/telemetry-store.js';

export interface MetricsPageData {
  /** False while PostgreSQL is unreachable: the page says so instead of failing. */
  ready: boolean;
  metrics: MetricRow[];
  sessions: SessionSummary[];
  live: string | null;
}

export const serverLoaders = {
  default: defineLoader<MetricsPageData>(async () => {
    const live = getTelemetryState().sessionKey;
    try {
      const pool = getMetricsPool();
      const [metrics, sessions] = await Promise.all([listMetrics(pool), listSessions(pool)]);
      return { ready: true, metrics, sessions, live };
    } catch {
      return { ready: false, metrics: [], sessions: [], live };
    }
  }),
};
