import type { Pool } from 'pg';
import type { CarPick, ExploreUnresolved, RelativePick } from '@iracing-engineer/types';
import { resolveCars, type StandingRow } from '../overlays/metrics/aliases.js';

/** A query's car picks in one session: the cars, and which relative picks chose each (Docs/Specs/live-session-charts.md §1). */
export interface ResolvedPicks {
  cars: number[];
  byCar: Map<number, RelativePick[]>;
  unresolved: ExploreUnresolved[];
}

/**
 * The cars a query's picks name in one session. A relative pick is the overlay alias of the same name, worked out from
 * the standings relative to the caller's car: `leader` needs no car of the caller's, the others do. A specific car is
 * taken as given.
 */
export function resolvePicks(
  picks: readonly CarPick[],
  sessionKey: string,
  player: number | null,
  standings: readonly StandingRow[],
): ResolvedPicks {
  const aliases = resolveCars({
    standings,
    playerIdx: player,
    cameraIdx: null,
    occupant: () => null,
  });
  const cars: number[] = [];
  const byCar = new Map<number, RelativePick[]>();
  const unresolved: ExploreUnresolved[] = [];
  const add = (carIdx: number) => {
    if (!cars.includes(carIdx)) cars.push(carIdx);
  };
  for (const pick of picks) {
    if (typeof pick === 'number') {
      add(pick);
      continue;
    }
    const carIdx = aliases[pick];
    if (carIdx === null) {
      unresolved.push({
        pick,
        sessionKey,
        reason: player === null && pick !== 'leader' ? 'no_car' : 'none',
      });
      continue;
    }
    add(carIdx);
    byCar.set(carIdx, [...(byCar.get(carIdx) ?? []), pick]);
  }
  return { cars, byCar, unresolved };
}

/** Live race state as standings: a car without a position (0 or less) has none. */
export function standingsOf(
  field: Iterable<{ carIdx: number; position: number; classPosition: number; carClassId: number }>,
): StandingRow[] {
  return [...field].map((c) => ({
    carIdx: c.carIdx,
    position: c.position > 0 ? c.position : null,
    classPosition: c.classPosition > 0 ? c.classPosition : null,
    className: String(c.carClassId),
  }));
}

/**
 * A session's standings at its end: the last sampling tick, or each car's last stored point once the raw samples of a
 * rolled-up session are gone. Classes compare by id.
 */
export async function finishedStandings(pool: Pool, sessionKey: string): Promise<StandingRow[]> {
  const toRow = (r: {
    car_idx: number;
    position: number | null;
    class_position: number | null;
    car_class_id: number | null;
  }) => ({
    carIdx: r.car_idx,
    position: r.position !== null && r.position > 0 ? r.position : null,
    classPosition: r.class_position !== null && r.class_position > 0 ? r.class_position : null,
    className: r.car_class_id === null ? null : String(r.car_class_id),
  });
  const raw = await pool.query(
    `SELECT t.car_idx, t.position, t.class_position, sc.car_class_id
       FROM car_samples t LEFT JOIN session_cars sc ON sc.session_key = t.session_key AND sc.car_idx = t.car_idx
      WHERE t.session_key = $1 AND t.ts = (SELECT max(ts) FROM car_samples WHERE session_key = $1)`,
    [sessionKey],
  );
  if (raw.rows.length > 0) return raw.rows.map(toRow);
  const stored = await pool.query(
    `SELECT DISTINCT ON (b.car_idx) b.car_idx, b.position, b.class_position, sc.car_class_id
       FROM car_sample_buckets b LEFT JOIN session_cars sc ON sc.session_key = b.session_key AND sc.car_idx = b.car_idx
      WHERE b.session_key = $1 ORDER BY b.car_idx, b.seq DESC`,
    [sessionKey],
  );
  return stored.rows.map(toRow);
}
