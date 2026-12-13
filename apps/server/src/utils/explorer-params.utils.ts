// Ported from apps/hub-server/src/explorer/params.ts (Docs/Specs/server-explorer-feed.md). metricFieldFor comes from metric-lines.ts.
import type { ExplorerAxis, ExplorerPointKey } from '@iracing-engineer/types';

export interface ExplorerParams {
  session: string | null;
  cars: number[];
  drivers: string[];
  point: ExplorerPointKey;
  axis: ExplorerAxis;
  scope: 'overall' | 'class';
  metric: number | null;
  maxLines: number | null;
}

export const POINTS: readonly ExplorerPointKey[] = [
  'lap_time',
  'fuel_used',
  'position',
  'class_position',
  'gap_to_leader',
  'gap_ahead',
  'gap_behind',
];

const MAX_LIST = 12;
const MAX_LINES = 60;

const csv = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_LIST);

/** The query string as a request: anything unknown or out of range falls back to its default. */
export function parseParams(sp: Record<string, string | undefined>): ExplorerParams {
  const point = POINTS.find((p) => p === sp.point) ?? 'lap_time';
  const metric = Number(sp.metric);
  const lines = Number(sp.lines);
  return {
    session: sp.session && sp.session.length <= 200 ? sp.session : null,
    cars: csv(sp.cars)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n < 1000),
    drivers: csv(sp.drivers).filter((d) => d.length <= 64),
    point,
    axis: sp.axis === 'stint' ? 'stint' : 'session',
    scope: sp.scope === 'class' ? 'class' : 'overall',
    metric: Number.isInteger(metric) && metric > 0 ? metric : null,
    maxLines: Number.isInteger(lines) && lines > 0 ? Math.min(lines, MAX_LINES) : null,
  };
}

/** The metric source and field a chart's data point can carry a reference line for. */
export function metricFieldFor(point: ExplorerPointKey): { source: string; field: string } | null {
  switch (point) {
    case 'lap_time':
      return { source: 'laps', field: 'lap_time' };
    case 'fuel_used':
      return { source: 'laps', field: 'fuel_used' };
    case 'position':
    case 'class_position':
    case 'gap_to_leader':
      return { source: 'car_samples', field: point };
    default:
      return null; // gap to the car ahead or behind is derived, not stored
  }
}
