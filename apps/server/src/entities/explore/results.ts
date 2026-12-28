import type {
  ExploreLapFlag,
  ExploreCut,
  ExploreDimension,
  ExploreGroupValue,
  ExploreLimits,
  ExploreResult,
  ExploreSeries,
} from '@iracing-engineer/types';
import type { BuiltExplore } from '../../utils/explore-query.utils.js';
import type { SessionTargets } from '../metrics/queries.js';
import type { SessionLabelRow } from './queries.js';
import type { ResolvedPicks } from './picks.js';

/** What a result's groups are named by: each session's cars and drivers, and each session's track and date. */
export interface ExploreLabels {
  targets: ReadonlyMap<string, SessionTargets>;
  sessions: readonly SessionLabelRow[];
}

type Row = Record<string, unknown>;

/** A result before the service adds what the query ran over. */
export type ShapedResult = ExploreResult extends infer R
  ? R extends ExploreResult
    ? Omit<R, 'carDataLimited' | 'sessions' | 'ms' | 'unresolved' | 'live' | 'versions'>
    : never
  : never;

/** A numeric column as pg returns it (a bigint or numeric arrives as a string); null stays null. */
function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function sessionLabel(row: SessionLabelRow | undefined, key: string): string {
  if (!row) return key;
  const d = row.startedAt;
  const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const type = row.sessionType?.toLowerCase() === 'unknown' ? null : row.sessionType;
  return [row.trackName, date, type].filter(Boolean).join(' · ');
}

/** Names one group value; a car's label is its own session's, so a row's session decides it. */
export function groupValue(
  dimension: ExploreDimension,
  raw: unknown,
  sessionKey: string,
  labels: ExploreLabels,
): ExploreGroupValue {
  if (raw === null || raw === undefined)
    return { dimension, id: null, label: dimension === 'class' ? 'No class' : '—' };
  const id = String(raw);
  switch (dimension) {
    case 'driver': {
      for (const t of [labels.targets.get(sessionKey), ...labels.targets.values()]) {
        const d = t?.drivers.find((x) => x.driverId === id);
        if (d?.driverName) return { dimension, id, label: d.driverName };
      }
      return { dimension, id, label: id };
    }
    case 'car': {
      const car = labels.targets.get(sessionKey)?.cars.find((c) => c.carIdx === Number(raw));
      const number = car?.carNumber ? `#${car.carNumber}` : `Car ${id}`;
      return { dimension, id, label: car?.teamName ? `${number} ${car.teamName}` : number };
    }
    case 'class': {
      for (const t of [labels.targets.get(sessionKey), ...labels.targets.values()]) {
        const c = t?.cars.find((x) => x.carClassId === Number(raw));
        if (c?.carClassName) return { dimension, id, label: c.carClassName };
      }
      return { dimension, id, label: `Class ${id}` };
    }
    case 'stint':
      return { dimension, id, label: `Stint ${id}` };
    case 'session': {
      const label = sessionLabel(
        labels.sessions.find((s) => s.sessionKey === id),
        id,
      );
      // Two sessions of one type at one track on one day read the same: the sub-session id tells them apart.
      const clash = labels.sessions.some(
        (s) => s.sessionKey !== id && sessionLabel(s, s.sessionKey) === label,
      );
      return { dimension, id, label: clash ? `${label} · ${id.split(':')[0]}` : label };
    }
  }
}

/** The rows a built query returned, as the result its shape promises. No data stays `null`, never 0. */
export function shapeResult(
  built: BuiltExplore,
  rows: Row[],
  sessions: readonly string[],
  labels: ExploreLabels,
  limits: ExploreLimits,
  picks?: ReadonlyMap<string, Pick<ResolvedPicks, 'cars' | 'byCar'>>,
): ShapedResult {
  const sessionIdx = built.dimensions.indexOf('session');
  const carIdxAt = built.dimensions.indexOf('car');
  /**
   * The car a line is: its car group, else the one car the picks name in its session. With the relative picks that
   * chose it, the page labels it "Car ahead · #23".
   */
  const carOf = (row: Row): Pick<ExploreSeries, 'carIdx' | 'pick'> => {
    const sessionKey = sessionIdx >= 0 ? String(row[`g${sessionIdx}`]) : sessions[0];
    const resolved = picks?.get(sessionKey);
    const raw =
      carIdxAt >= 0 ? row[`g${carIdxAt}`] : resolved?.cars.length === 1 ? resolved.cars[0] : null;
    if (raw === null || raw === undefined) return {};
    const carIdx = Number(raw);
    const pick = resolved?.byCar.get(carIdx);
    return pick ? { carIdx, pick } : { carIdx };
  };
  const groupsOf = (row: Row): ExploreGroupValue[] => {
    const sessionKey = sessionIdx >= 0 ? String(row[`g${sessionIdx}`]) : sessions[0];
    return built.dimensions.map((d, i) => groupValue(d, row[`g${i}`], sessionKey, labels));
  };

  if (built.shape === 'value') {
    const row = rows[0] ?? {};
    return { shape: 'value', value: num(row.value), samples: num(row.samples) ?? 0, cut: {} };
  }

  if (built.shape === 'rows') {
    const total = num(rows[0]?.total) ?? 0;
    const cut: ExploreCut = total > rows.length ? { rows: { shown: rows.length, total } } : {};
    return {
      shape: 'rows',
      rows: rows.map((r) => ({
        groups: groupsOf(r),
        value: num(r.value),
        samples: num(r.samples) ?? 0,
      })),
      cut,
    };
  }

  // Rows arrive ordered by line, then by x: a new group key starts a new line.
  const series: ExploreSeries[] = [];
  const keyOf = (r: Row) => JSON.stringify(built.dimensions.map((_, i) => r[`g${i}`] ?? null));
  let key: string | null = null;
  let cutLines = 0;
  for (const r of rows) {
    const k = keyOf(r);
    if (k !== key) {
      key = k;
      series.push({ groups: groupsOf(r), points: [], ...carOf(r) });
      if ((num(r.npoints) ?? 0) > limits.maxPoints) cutLines++;
    }
    // A lap-distance point's x is its bucket's number; its bucket is `xw` tenths of a lap wide.
    const x = r.xw == null ? Number(r.x) : (Number(r.x) * Number(r.xw)) / 10;
    const flags: ExploreLapFlag[] = [];
    if (r.fi === true) flags.push('in_lap');
    if (r.fo === true) flags.push('out_lap');
    if (r.fv === true) flags.push('invalid');
    series[series.length - 1].points.push(
      flags.length > 0 ? { x, y: num(r.y), flags } : { x, y: num(r.y) },
    );
  }
  const totalLines = num(rows[0]?.groups) ?? 0;
  const cut: ExploreCut = {};
  if (totalLines > series.length) cut.lines = { shown: series.length, total: totalLines };
  if (cutLines > 0) cut.points = cutLines;
  return { shape: 'series', series, cut };
}
