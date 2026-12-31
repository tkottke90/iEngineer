/**
 * The Data Explorer's answers, all worked out from one invented race, so the numbers agree from page to page. The query
 * engine needs PostgreSQL, which a screenshot has not got; this calculates the few query shapes the pictures use. The
 * catalogue and the built-in metrics are the server's own.
 */
import type {
  CarPick,
  ExploreAggregation,
  ExploreLapFlag,
  ExploreQuery,
  ExploreResult,
} from '@iracing-engineer/types';
import type { MetricDefinition } from '../../../server/src/types/metrics.js';
import { bestFirst } from '../../../server/src/utils/explore-query.utils.js';
import { BUILTINS } from '../../../server/src/entities/metrics/builtins.js';
import { catalogue } from '../../../server/src/utils/explore-whitelist.utils.js';
import { APP_SHELL } from './app';
import { DASHBOARD, NOW } from './race';

export { NOW };
export { SCOPE } from './race-control';
export const CHANNELS: Record<string, unknown> = { dashboard: DASHBOARD };

export const SESSION = '902:0';
const PLAYER = 7;
const LAPS = 24;
const PIT_SECONDS = 34.2;
const HOUR = 3_600_000;

const CARS = [
  { carIdx: 7, number: '7', team: 'Hayes Racing', pace: 138.2, pit: 12 },
  { carIdx: 12, number: '12', team: 'Moreau Motorsport', pace: 137.9, pit: 10 },
  { carIdx: 22, number: '22', team: 'Becker GT', pace: 138.4, pit: 13 },
  { carIdx: 40, number: '40', team: 'Okafor Racing', pace: 138.9, pit: 11 },
];
const driverOf = (carIdx: number, stint: number): string =>
  carIdx === PLAYER
    ? ['Jordan Hayes', 'Priya Natarajan'][stint - 1]!
    : { 12: 'Alex Moreau', 22: 'Tom Becker', 40: 'Sam Okafor' }[carIdx]!;

interface Lap {
  carIdx: number;
  lap: number;
  stint: number;
  lapInStint: number;
  driver: string;
  time: number;
  fuel: number | null;
  flags: ExploreLapFlag[];
  valid: boolean;
  position: number;
  gapAhead: number | null;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

function race(): Lap[] {
  const laps: Lap[] = CARS.flatMap((car) =>
    Array.from({ length: LAPS }, (_, i): Lap => {
      const lap = i + 1;
      const stint = lap <= car.pit ? 1 : 2;
      const lapInStint = stint === 1 ? lap - 1 : lap - car.pit - 1;
      const inLap = lap === car.pit;
      const outLap = lap === car.pit + 1;
      // The second driver of our car is a little slower and wears the tyres less.
      const second = car.carIdx === PLAYER && stint === 2;
      const wear = lapInStint * (second ? 0.035 : 0.075);
      const wobble = 0.22 * Math.sin(lap * 1.7 + car.carIdx);
      const extra = (lap === 1 ? 6.4 : 0) + (inLap ? 4.1 : 0) + (outLap ? 27.5 : 0);
      return {
        carIdx: car.carIdx,
        lap,
        stint,
        lapInStint,
        driver: driverOf(car.carIdx, stint),
        time: round(car.pace + (second ? 0.45 : 0) + wear + wobble + extra),
        fuel:
          car.carIdx === PLAYER
            ? round(3.08 + 0.05 * Math.sin(lap * 0.9) - (outLap ? 0.4 : 0))
            : null,
        flags: [
          ...(inLap ? (['in_lap'] as const) : []),
          ...(outLap ? (['out_lap'] as const) : []),
          ...(lap === 1 ? (['invalid'] as const) : []),
        ],
        valid: lap > 1 && !inLap && !outLap,
        position: 0,
        gapAhead: null,
      };
    }),
  );
  for (let lap = 1; lap <= LAPS; lap++) {
    const order = CARS.map((c) => ({
      carIdx: c.carIdx,
      total: laps
        .filter((l) => l.carIdx === c.carIdx && l.lap <= lap)
        .reduce((s, l) => s + l.time, 0),
    })).sort((a, b) => a.total - b.total);
    order.forEach((o, i) => {
      const row = laps.find((l) => l.carIdx === o.carIdx && l.lap === lap)!;
      row.position = i + 1;
      row.gapAhead = i === 0 ? null : round(o.total - order[i - 1]!.total);
    });
  }
  return laps;
}

export const RACE_LAPS = race();

/** The car a relative pick means, from the last lap's order. */
function carFor(pick: CarPick): number | null {
  if (typeof pick === 'number') return pick;
  const order = RACE_LAPS.filter((l) => l.lap === LAPS).sort((a, b) => a.position - b.position);
  const me = order.findIndex((l) => l.carIdx === PLAYER);
  const at = { player: me, ahead: me - 1, behind: me + 1, leader: 0, classLeader: 0 }[pick];
  return order[at]?.carIdx ?? null;
}

function summarise(values: number[], how: ExploreAggregation, p = 0.5): number | null {
  if (how === 'count') return values.length;
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((a, b) => a + b, 0);
  const mean = sum / values.length;
  switch (how) {
    case 'min':
      return sorted[0]!;
    case 'max':
      return sorted[sorted.length - 1]!;
    case 'sum':
      return round(sum);
    case 'first':
      return values[0]!;
    case 'last':
      return values[values.length - 1]!;
    case 'percentile':
      return sorted[Math.floor(p * (sorted.length - 1))]!;
    case 'stddev':
      return values.length < 2
        ? null
        : round(Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1)));
    default:
      return round(mean);
  }
}

/** The query's answer over the invented race. */
export function run(query: ExploreQuery): ExploreResult {
  const picks = query.filter.cars?.map(carFor) ?? null;
  const read = (l: Lap): number | null =>
    query.field === 'fuel_used'
      ? l.fuel
      : query.field === 'gap_ahead'
        ? l.gapAhead
        : query.field === 'position'
          ? l.position
          : l.time;
  // Pace reads valid laps unless the query says otherwise.
  const validOnly = query.field === 'lap_time' && query.filter.validForPace !== null;
  const carData = query.field === 'fuel_used';
  const picked = RACE_LAPS.filter(
    (l) =>
      (!picks || picks.includes(l.carIdx)) &&
      (!validOnly || l.valid) &&
      (query.window.kind !== 'lastStint' || l.stint === 2),
  );
  const rows = carData ? picked.filter((l) => l.carIdx === PLAYER) : picked;
  const base = {
    cut: {},
    live: false,
    versions: {},
    unresolved: [],
    carDataLimited: carData && picked.some((l) => l.carIdx !== PLAYER),
    sessions: [SESSION],
    ms: 24,
  };
  const groupOf = (l: Lap) =>
    query.groupBy.map((dimension) => {
      const car = CARS.find((c) => c.carIdx === l.carIdx)!;
      if (dimension === 'driver') return { dimension, id: l.driver, label: l.driver };
      if (dimension === 'car')
        return { dimension, id: String(l.carIdx), label: `#${car.number} ${car.team}` };
      return { dimension, id: String(l.stint), label: `Stint ${l.stint}` };
    });
  const groups = new Map<string, Lap[]>();
  for (const l of rows) {
    const key = JSON.stringify(groupOf(l));
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const valuesOf = (ls: Lap[]) => ls.map(read).filter((v): v is number => v !== null);
  const level = (ls: Lap[], how = query.aggregation) => summarise(valuesOf(ls), how, query.p);

  if (query.axis) {
    const x = (l: Lap) =>
      query.axis === 'lapInStint' ? l.lapInStint : query.axis === 'stint' ? l.stint : l.lap;
    const series = [...groups.entries()].map(([key, ls]) => {
      const steps = [...new Set(ls.map(x))].sort((a, b) => a - b);
      let total = 0;
      const points = steps.flatMap((step) => {
        const from = query.rolling ? step - query.rolling + 1 : step;
        const here = ls.filter((l) => x(l) >= from && x(l) <= step);
        let y = level(here);
        if (y === null) return [];
        if (query.cumulative) y = total = round(total + y);
        const single =
          query.source === 'laps' && !query.rolling && !query.cumulative && here.length === 1;
        const one = single ? here[0]!.flags : [];
        return [{ x: step, y, ...(one.length ? { flags: one } : {}) }];
      });
      const cars = new Set(ls.map((l) => l.carIdx));
      return {
        groups: JSON.parse(key),
        points,
        ...(cars.size === 1 ? { carIdx: [...cars][0] } : {}),
        ...(query.reference ? { reference: level(ls, query.reference.aggregation) } : {}),
      };
    });
    const carsShown = [...new Set(rows.map((l) => l.carIdx))];
    const markers = (query.markers ?? []).flatMap((kind) =>
      carsShown.map((carIdx) => {
        const pit = CARS.find((c) => c.carIdx === carIdx)!.pit;
        return {
          kind,
          sessionKey: SESSION,
          carIdx,
          x: kind === 'pits' ? pit : pit + 1,
          label:
            kind === 'pits'
              ? `Pit · ${PIT_SECONDS} s`
              : kind === 'stints'
                ? 'Stint 2'
                : `Driver: ${driverOf(carIdx, 2)}`,
        };
      }),
    );
    return { ...base, shape: 'series', series, ...(query.markers ? { markers } : {}) };
  }

  if (query.groupBy.length) {
    const order = query.topK?.order ?? (bestFirst(query) === 'ASC' ? 'asc' : 'desc');
    let out = [...groups.entries()]
      .map(([key, ls]) => ({
        groups: JSON.parse(key),
        value: level(ls),
        samples: valuesOf(ls).length,
      }))
      .sort((a, b) =>
        a.value === null
          ? 1
          : b.value === null
            ? -1
            : order === 'asc'
              ? a.value - b.value
              : b.value - a.value,
      );
    if (query.topK) out = out.slice(0, query.topK.k);
    return { ...base, shape: 'rows', rows: out };
  }

  return { ...base, shape: 'value', value: level(rows), samples: valuesOf(rows).length };
}

const startedAt = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();
const SESSIONS = [
  {
    sessionKey: SESSION,
    trackName: 'Spa',
    sessionType: 'Race',
    startedAt: startedAt(20),
    endedAt: startedAt(19),
  },
  {
    sessionKey: '901:0',
    trackName: 'Monza',
    sessionType: 'Race',
    startedAt: startedAt(188),
    endedAt: startedAt(187),
  },
  {
    sessionKey: '900:0',
    trackName: 'Spa',
    sessionType: 'Practice',
    startedAt: startedAt(212),
    endedAt: startedAt(211),
  },
];

const row = (id: number, m: (typeof BUILTINS)[number]) => ({
  id,
  ...m,
  builtin: true,
  userId: null,
  owned: false,
  createdAt: startedAt(900),
  updatedAt: startedAt(900),
});
export const MY_METRICS = [
  {
    id: 101,
    name: 'Clean stint pace',
    slug: 'clean_stint',
    description: 'Average lap of the current stint, traffic and all.',
    definition: BUILTINS[2]!.definition,
    builtin: false,
    userId: 1,
    owned: true,
    createdAt: startedAt(100),
    updatedAt: startedAt(40),
  },
  {
    id: 102,
    name: 'Fuel per lap',
    slug: 'fuel_lap',
    description: 'Average fuel used over a lap.',
    definition: {
      source: 'laps',
      field: 'fuel_used',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
    },
    builtin: false,
    userId: 1,
    owned: true,
    createdAt: startedAt(90),
    updatedAt: startedAt(90),
  },
];
export const METRICS = [...BUILTINS.map((m, i) => row(i + 1, m)), ...MY_METRICS];

export const TARGETS = {
  cars: CARS.map((c) => ({
    carIdx: c.carIdx,
    carNumber: c.number,
    teamName: c.team,
    carClassId: 1,
    carClassName: 'GT3',
  })),
  drivers: [...new Set(RACE_LAPS.map((l) => l.driver))].map((name, i) => ({
    driverId: String(100001 + i),
    driverName: name,
    carIdxs: [RACE_LAPS.find((l) => l.driver === name)!.carIdx],
  })),
  yourCar: PLAYER,
};

/** A metric for the caller's own car, as the Metrics page asks for it. */
function evaluate(m: (typeof METRICS)[number]) {
  const d = m.definition as MetricDefinition;
  const head = { metricId: m.id, sessionKey: SESSION, target: { carIdx: PLAYER }, partial: false };
  // Our car's one stop, as the markers label it.
  if (d.source === 'pit_stops') return { ...head, value: PIT_SECONDS, samples: 1, status: 'ok' };
  const result = run(
    query({
      field: d.field,
      aggregation: d.aggregation,
      window: d.window,
      filter: { validForPace: true, cars: ['player'] },
      ...(d.shape === 'series' ? { axis: 'stint' as const, groupBy: ['car' as const] } : {}),
    }),
  );
  if (result.shape === 'series') {
    return { ...head, points: result.series[0]?.points ?? [], status: 'ok' };
  }
  const value = result.shape === 'value' ? result.value : null;
  const samples = result.shape === 'value' ? result.samples : 0;
  return { ...head, value, samples, status: value === null ? 'no_data' : 'ok' };
}

/** A query as the builder holds it, over the newest session. */
export const query = (q: Partial<ExploreQuery> = {}): ExploreQuery => ({
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  sessions: [],
  filter: { validForPace: true },
  window: { kind: 'all' },
  groupBy: [],
  ...q,
});

export const explorePath = (q: ExploreQuery, more = '') =>
  `/data-explorer?q=${encodeURIComponent(JSON.stringify(q))}${more}`;

/** What the Data Explorer's screens ask for, with `q` answered. */
export const exploreApi = (q: ExploreQuery = query()): Record<string, unknown> => ({
  ...APP_SHELL,
  '/api/v1/dashboard': DASHBOARD,
  '/api/v1/explore/catalogue': catalogue({
    maxSessions: 3,
    maxGroups: 2,
    maxLines: 20,
    defaultLines: 10,
    maxRows: 200,
    maxPoints: 1000,
    sampleRefetchMs: 10_000,
  } as never),
  '/api/v1/metrics/sessions': { live: null, sessions: SESSIONS },
  '/api/v1/metrics/sessions/902%3A0/targets': TARGETS,
  '/api/v1/metrics': { metrics: METRICS },
  'POST /api/v1/explore': run(q),
  ...Object.fromEntries(
    METRICS.flatMap((m) => [
      [`/api/v1/metrics/${m.id}`, m],
      [`/api/v1/metrics/${m.id}/evaluate`, evaluate(m)],
    ]),
  ),
});
