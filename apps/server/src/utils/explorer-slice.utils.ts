// Ported from apps/hub-server/src/explorer/slice.ts (Docs/Specs/server-explorer-feed.md).
import type {
  ExplorerAxis,
  ExplorerLine,
  ExplorerLinePoint,
  ExplorerPoint,
  ExplorerPointKey,
  ExplorerSlice,
  ExplorerSnapshot,
} from '@iracing-engineer/types';
import { assignStint, bucketPoints } from './explorer-series.utils.js';

export const LAP_POINTS: readonly ExplorerPointKey[] = ['lap_time', 'fuel_used'];
/** Most points a series sends on the session axis. */
export const MAX_SERIES_POINTS = 1000;
/** Stint lines drawn at first on the stint axis. */
export const DEFAULT_MAX_LINES = 12;

export interface SliceRequest {
  cars: number[];
  /** Limit lines to these drivers (empty: all). */
  drivers: string[];
  point: ExplorerPointKey;
  axis: ExplorerAxis;
  /** Order for the gap-ahead and gap-behind points. */
  scope: 'overall' | 'class';
  maxLines?: number;
  /** Cars whose car data (fuel, pit service) the caller may see; others keep field data only. Default: all. */
  allowedCars?: ReadonlySet<number> | 'all';
}

function pointValue(
  p: ExplorerPoint,
  key: ExplorerPointKey,
  scope: 'overall' | 'class',
): { y: number | null; other: number | null } {
  const cls = scope === 'class';
  switch (key) {
    case 'position':
      return { y: p.position, other: null };
    case 'class_position':
      return { y: p.classPosition, other: null };
    case 'gap_to_leader':
      return { y: p.gapToLeader, other: null };
    case 'gap_ahead':
      return {
        y: cls ? p.classGapAhead : p.gapAhead,
        other: cls ? p.classAheadCarIdx : p.aheadCarIdx,
      };
    case 'gap_behind':
      return {
        y: cls ? p.classGapBehind : p.gapBehind,
        other: cls ? p.classBehindCarIdx : p.behindCarIdx,
      };
    default:
      return { y: null, other: null };
  }
}

export function emptySlice(
  state: 'empty' | 'unavailable',
  req: Pick<SliceRequest, 'axis' | 'point'>,
  sessionKey: string | null = null,
): ExplorerSlice {
  return {
    state,
    sessionKey,
    live: false,
    stale: false,
    builtAt: null,
    axis: req.axis,
    point: req.point,
    scope: 'overall',
    sessions: [],
    liveSessionKey: null,
    cars: [],
    drivers: [],
    selectedCars: [],
    lines: [],
    hiddenLines: 0,
    stints: [],
    occupancy: [],
    pitStops: [],
    metrics: [],
    metricLines: [],
    metricNote: null,
  };
}

/**
 * The part of a cached snapshot the page asked for. Pure: metrics are added by
 * the caller. A null value stays a null `y`, which the chart draws as a break.
 */
export function sliceSnapshot(snap: ExplorerSnapshot, req: SliceRequest): ExplorerSlice {
  const wanted = new Set(req.cars);
  const selected = snap.cars.map((c) => c.carIdx).filter((i) => wanted.has(i));
  const driverFilter = new Set(req.drivers);
  const keep = (id: string | null) => driverFilter.size === 0 || (id !== null && driverFilter.has(id));
  const isLapPoint = LAP_POINTS.includes(req.point);
  const stintsBy = (carIdx: number) => snap.stints.filter((s) => s.carIdx === carIdx);

  const all: { line: ExplorerLine; startedAt: string }[] = [];

  for (const carIdx of selected) {
    const stints = stintsBy(carIdx);
    if (isLapPoint) {
      const laps = snap.laps.filter((l) => l.carIdx === carIdx && keep(l.driverId));
      const ownCarData = carDataAllowed(req, carIdx);
      // Another car's fuel is a gap, never 0 (Docs/Specs/session-bindings.md §4).
      const value = (l: (typeof laps)[number]) =>
        req.point === 'lap_time' ? l.lapTime : ownCarData ? l.fuelUsed : null;
      if (req.axis === 'session') {
        all.push({
          startedAt: '',
          line: {
            id: `car${carIdx}`,
            carIdx,
            driverId: null,
            stintNo: null,
            points: laps.map((l) => ({ x: l.lap, y: value(l), lap: l.lap, flags: l.flags })),
          },
        });
      } else {
        for (const st of stints) {
          const pts = laps.filter((l) => l.stintNo === st.stintNo && l.lapInStint !== null);
          if (!pts.length) continue;
          all.push({
            startedAt: st.startedAt,
            line: {
              id: `car${carIdx}s${st.stintNo}`,
              carIdx,
              driverId: st.driverId,
              stintNo: st.stintNo,
              points: pts.map((l) => ({
                x: l.lapInStint!,
                y: value(l),
                lap: l.lap,
                flags: l.flags,
              })),
            },
          });
        }
      }
      continue;
    }

    const series = snap.series.find((s) => s.carIdx === carIdx)?.points ?? [];
    if (req.axis === 'session') {
      const last = series.length ? series[series.length - 1].x : 0;
      const width = Math.max(0.1, Math.ceil((last / MAX_SERIES_POINTS) * 100) / 100);
      const pts = series.length > MAX_SERIES_POINTS ? bucketPoints(series, width) : series;
      all.push({
        startedAt: '',
        line: {
          id: `car${carIdx}`,
          carIdx,
          driverId: null,
          stintNo: null,
          points: pts.map((p) => toLinePoint(p, p.x, req)),
        },
      });
    } else {
      const byStint = new Map<number, ExplorerLinePoint[]>();
      for (const p of series) {
        // A sample at x is during lap floor(x) + 1.
        const hit = assignStint(Math.floor(p.x) + 1, stints);
        const st = stints.find((s) => s.stintNo === hit?.stintNo);
        if (!hit || !st || st.startLap === null) continue;
        const list = byStint.get(st.stintNo) ?? [];
        list.push(toLinePoint(p, p.x - st.startLap, req));
        byStint.set(st.stintNo, list);
      }
      for (const st of stints) {
        const pts = byStint.get(st.stintNo);
        if (!pts?.length) continue;
        all.push({
          startedAt: st.startedAt,
          line: {
            id: `car${carIdx}s${st.stintNo}`,
            carIdx,
            driverId: st.driverId,
            stintNo: st.stintNo,
            points: pts,
          },
        });
      }
    }
  }

  let chosen = all;
  if (req.axis === 'stint') {
    chosen = all.filter(({ line }) => keep(line.driverId));
    // Newest stints first when the cap bites.
    chosen = [...chosen].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  }
  const max = req.maxLines ?? DEFAULT_MAX_LINES;
  const shown = req.axis === 'stint' ? chosen.slice(0, max) : chosen;

  return {
    state: snap.cars.length || snap.laps.length ? 'ok' : 'empty',
    sessionKey: snap.sessionKey,
    live: snap.live,
    stale: snap.stale,
    builtAt: snap.builtAt,
    axis: req.axis,
    point: req.point,
    scope: req.scope,
    sessions: [],
    liveSessionKey: null,
    cars: snap.cars,
    drivers: snap.drivers,
    selectedCars: selected,
    lines: shown.map((s) => s.line),
    hiddenLines: chosen.length - shown.length,
    stints: snap.stints.filter((s) => wanted.has(s.carIdx)),
    occupancy: snap.occupancy.filter((o) => wanted.has(o.carIdx)),
    pitStops: snap.pitStops
      .filter((p) => wanted.has(p.carIdx))
      .map((p) => (carDataAllowed(req, p.carIdx) ? p : { ...p, fuelAdded: null, repairLeftAtEntry: null })),
    metrics: [],
    metricLines: [],
    metricNote: null,
  };
}

function toLinePoint(p: ExplorerPoint, x: number, req: SliceRequest): ExplorerLinePoint {
  const { y, other } = pointValue(p, req.point, req.scope);
  return other === null ? { x, y } : { x, y, otherCarIdx: other };
}

/** Whether the caller may see this car's car data (fuel, pit service). */
function carDataAllowed(req: SliceRequest, carIdx: number): boolean {
  const allowed = req.allowedCars ?? 'all';
  return allowed === 'all' || allowed.has(carIdx);
}
