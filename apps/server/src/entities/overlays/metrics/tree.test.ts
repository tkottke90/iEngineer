// Ported from apps/hub-server/tests/unit/overlays/metrics/tree.test.ts.
import { expect } from 'chai';
import { TestTypes } from '../../../../test/helpers/test-types.js';
import type { OverlayMetricEntry, OverlayMetricTeammate } from '@iracing-engineer/types';
import {
  entryKey,
  type CachedResult,
  type ExposedMetric,
  type MetricsInput,
} from './types.js';
import { buildMetricsTree } from './tree.js';
import type { AliasTarget, StandingRow } from './aliases.js';
import { sampleMetrics } from '../sample.js';

const def = (shape?: 'series') =>
  ({
    source: 'laps',
    field: 'lap_time',
    aggregation: 'avg',
    filter: {},
    window: { kind: 'all' },
    ...(shape ? { shape, groupBy: 'lap' as const } : {}),
  }) as ExposedMetric['definition'];

const pace: ExposedMetric = { id: 1, slug: 'pace', name: 'Pace', definition: def(), stamp: 'a' };
const trend: ExposedMetric = {
  id: 2,
  slug: 'trend',
  name: 'Trend',
  definition: def('series'),
  stamp: 'a',
};

const standings: StandingRow[] = [
  { carIdx: 10, position: 1, classPosition: 1, className: 'GT3' },
  { carIdx: 11, position: 2, classPosition: 2, className: 'GT3' },
  { carIdx: 12, position: 3, classPosition: 3, className: 'GT3' },
];
const ctx = { standings, playerIdx: 12, cameraIdx: 10 };

function input(cache: Record<string, CachedResult>, exposed = [pace, trend]): MetricsInput {
  return {
    exposed,
    teammates: [
      { id: 'dA', name: 'Alice' },
      { id: 'dB', name: 'Bob' },
    ],
    occupant: (i) => `d${i}`,
    get: (id: number, t: AliasTarget) => cache[entryKey(id, t)],
  };
}
const ok = (value: number): CachedResult => ({
  result: { value, samples: 5, partial: false, status: 'ok' },
  at: 0,
  stale: false,
  stamp: 'a',
});

describe('buildMetricsTree', () => {
  it(`reads each alias from the cache, by the car it points at now ${TestTypes.UNIT}`, () => {
    const cache = {
      [entryKey(1, { kind: 'car', id: 12 })]: ok(92.4),
      [entryKey(1, { kind: 'car', id: 11 })]: ok(92.3),
    };
    const t = buildMetricsTree(input(cache), ctx);
    expect(t.pace.player).to.deep.equal({ value: 92.4, samples: 5, partial: false, status: 'ok' });
    expect((t.pace.ahead as { value: number }).value).to.equal(92.3);
  });

  it(`reads the session alias from the whole session's entry ${TestTypes.UNIT}`, () => {
    const cache = { [entryKey(1, { kind: 'session' })]: ok(91.9) };
    const t = buildMetricsTree(input(cache), ctx);
    expect((t.pace.session as { value: number }).value).to.equal(91.9);
  });

  it(`moves an alias to another car at once when positions change ${TestTypes.UNIT}`, () => {
    const cache = {
      [entryKey(1, { kind: 'car', id: 11 })]: ok(92.3),
      [entryKey(1, { kind: 'car', id: 10 })]: ok(92.0),
    };
    const swapped: StandingRow[] = [
      { ...standings[1], position: 1 },
      { ...standings[0], position: 2 },
      standings[2],
    ];
    expect(
      (buildMetricsTree(input(cache), { ...ctx, standings }).pace.ahead as { value: number }).value,
    ).to.equal(92.3);
    expect(
      (
        buildMetricsTree(input(cache), { ...ctx, standings: swapped }).pace.ahead as {
          value: number;
        }
      ).value,
    ).to.equal(92.0); // car 10 is now the one directly ahead of the player
  });

  it(`is no data for an alias nobody holds, and pending for a car not yet evaluated ${TestTypes.UNIT}`, () => {
    const t = buildMetricsTree(input({}), { ...ctx, playerIdx: 10 });
    expect(t.pace.ahead).to.deep.equal({
      value: null,
      samples: 0,
      partial: false,
      status: 'no_data',
    });
    expect(t.pace.behind).to.deep.equal({
      value: null,
      samples: 0,
      partial: false,
      status: 'pending',
    });
  });

  it(`keeps a failed refresh visible as stale, but never hides no data behind it ${TestTypes.UNIT}`, () => {
    const stale = { ...ok(92.4), stale: true };
    const noData: CachedResult = {
      result: { value: null, samples: 0, partial: false, status: 'no_data' },
      at: 0,
      stale: true,
      stamp: 'a',
    };
    const t = buildMetricsTree(
      input({
        [entryKey(1, { kind: 'car', id: 12 })]: stale,
        [entryKey(1, { kind: 'car', id: 11 })]: noData,
      }),
      ctx,
    );
    expect((t.pace.player as { status: string }).status).to.equal('stale');
    expect((t.pace.ahead as { status: string }).status).to.equal('no_data');
  });

  it(`gives series as points, empty when there is no data ${TestTypes.UNIT}`, () => {
    const series: CachedResult = {
      result: {
        points: [
          { x: 1, y: 92 },
          { x: 2, y: 91.5 },
        ],
        partial: true,
        status: 'ok',
      },
      at: 0,
      stale: false,
      stamp: 'a',
    };
    const t = buildMetricsTree(input({ [entryKey(2, { kind: 'car', id: 12 })]: series }), ctx);
    expect(t.trend.player).to.deep.equal({
      points: [
        { x: 1, y: 92 },
        { x: 2, y: 91.5 },
      ],
      partial: true,
      status: 'ok',
    });
    expect(t.trend.leader).to.deep.equal({ points: [], partial: false, status: 'pending' });
  });

  it(`lists the teammates, each with its driver ${TestTypes.UNIT}`, () => {
    const cache = { [entryKey(1, { kind: 'driver', id: 'dA' })]: ok(92.1) };
    const mates = buildMetricsTree(input(cache), ctx).pace.teammates as OverlayMetricTeammate[];
    expect(mates.map((m) => m.driver)).to.deep.equal([
      { id: 'dA', name: 'Alice' },
      { id: 'dB', name: 'Bob' },
    ]);
    expect((mates[0] as { value: number }).value).to.equal(92.1);
    expect(mates[1].status).to.equal('pending');
  });

  it(`is empty when nothing is offered ${TestTypes.UNIT}`, () => {
    expect(buildMetricsTree(input({}, []), ctx)).to.deep.equal({});
  });

  it(`does not share point arrays with the cache ${TestTypes.UNIT}`, () => {
    const series: CachedResult = {
      result: { points: [{ x: 1, y: 1 }], partial: false, status: 'ok' },
      at: 0,
      stale: false,
      stamp: 'a',
    };
    const t = buildMetricsTree(input({ [entryKey(2, { kind: 'car', id: 12 })]: series }), ctx);
    (t.trend.player as { points: { y: number }[] }).points[0].y = 99;
    expect((series.result as { points: { y: number }[] }).points[0].y).to.equal(1);
  });
});

describe('sampleMetrics', () => {
  const e = (m: OverlayMetricEntry | OverlayMetricTeammate[]) => m as OverlayMetricEntry;

  it(`fills every alias, and varies with the tick ${TestTypes.UNIT}`, () => {
    const a = sampleMetrics(0, [pace, trend]);
    const b = sampleMetrics(30, [pace, trend]);
    expect(Object.keys(a.pace)).to.include.members([
      'player',
      'ahead',
      'leader',
      'current',
      'session',
      'teammates',
    ]);
    expect((e(a.pace.player) as { value: number }).value).to.not.equal(
      (e(b.pace.player) as { value: number }).value,
    );
    expect((a.pace.teammates as unknown[]).length).to.equal(3);
  });

  it(`is deterministic, and gives series points in order ${TestTypes.UNIT}`, () => {
    expect(sampleMetrics(5, [trend])).to.deep.equal(sampleMetrics(5, [trend]));
    const xs = (
      e(sampleMetrics(5, [trend]).trend.player) as { points: { x: number }[] }
    ).points.map((p) => p.x);
    expect(xs).to.deep.equal([...xs].sort((p, q) => p - q));
  });

  it(`is empty with nothing offered ${TestTypes.UNIT}`, () => {
    expect(sampleMetrics(1, [])).to.deep.equal({});
  });
});
