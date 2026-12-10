import { describe, it, beforeEach } from 'mocha';
import { expect } from 'chai';
import {
  rebuildOverlayMetrics,
  type EvaluatorDeps,
} from '../../../../src/overlays/metrics/evaluator.js';
import {
  clearMetricsSnapshot,
  entryKey,
  getMetricsSnapshot,
} from '../../../../src/overlays/metrics/cache.js';
import type { StandingRow } from '../../../../src/overlays/metrics/aliases.js';
import { MetricError } from '../../../../src/metrics/types.js';
import type { MetricDefinition, MetricRow } from '../../../../src/metrics/types.js';

const lapDef: MetricDefinition = {
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  filter: {},
  window: { kind: 'all' },
};
const row = (id: number, slug: string | null, over: Partial<MetricRow> = {}): MetricRow => ({
  id,
  name: `m${id}`,
  description: null,
  definition: lapDef,
  builtin: false,
  exposed: slug !== null,
  slug,
  createdAt: 't',
  updatedAt: 'u1',
  ...over,
});
const standings: StandingRow[] = [1, 2, 3, 4, 5, 6, 7].map((i) => ({
  carIdx: i,
  position: i,
  classPosition: i,
  className: 'GT3',
}));

function deps(over: Partial<EvaluatorDeps> = {}) {
  const calls: string[] = [];
  let bumps = 0;
  const d: EvaluatorDeps = {
    sessionKey: () => 'k',
    aliases: () => ({ standings, playerIdx: 4, cameraIdx: 7 }),
    occupant: (i) => `d${i}`,
    bump: () => void bumps++,
    loadMetrics: async () => [row(1, 'pace')],
    loadTeammates: async () => [
      { id: 'd4', name: 'Me' },
      { id: 'dX', name: 'Mate' },
    ],
    evalValue: async (_k, _d, t) => {
      calls.push(`${t.kind}:${t.id}`);
      return { value: 92, samples: 3, partial: false, status: 'ok' };
    },
    evalSeries: async () => ({ points: [{ x: 1, y: 2 }], partial: false, status: 'ok' }),
    ...over,
  };
  return { d, calls, bumps: () => bumps };
}

describe('rebuildOverlayMetrics', () => {
  beforeEach(() => clearMetricsSnapshot());

  it('evaluates the alias targets, their neighbours and the team once each, then redraws', async () => {
    const { d, calls, bumps } = deps();
    await rebuildOverlayMetrics(d);
    // cars: player 4, ahead 3, behind 5, leader 1, camera 7, neighbours 2..6; drivers: 4, 7, dX.
    expect(calls.filter((c) => c.startsWith('car')).sort()).to.deep.equal(
      [1, 2, 3, 4, 5, 6, 7].map((i) => `car:${i}`),
    );
    expect(calls.filter((c) => c.startsWith('driver')).sort()).to.deep.equal([
      'driver:d4',
      'driver:d7',
      'driver:dX',
    ]);
    expect(new Set(calls).size).to.equal(calls.length);
    expect(bumps()).to.equal(1);
    expect(getMetricsSnapshot().exposed.map((m) => m.slug)).to.deep.equal(['pace']);
  });

  it('only evaluates what is new on a quick second rebuild', async () => {
    const { d, calls } = deps({ now: () => 1_000 });
    await rebuildOverlayMetrics(d);
    calls.length = 0;
    // The camera moved to car 2 (already warm) and 6 stays: nothing is older than the fresh window.
    await rebuildOverlayMetrics({
      ...d,
      now: () => 2_000,
      aliases: () => ({ standings, playerIdx: 4, cameraIdx: 7 }),
    });
    expect(calls).to.deep.equal([]);
    await rebuildOverlayMetrics({ ...d, now: () => 10_000 });
    expect(calls.length).to.be.greaterThan(0);
  });

  it('evaluates a car the camera just reached, and nothing else', async () => {
    const wide: StandingRow[] = [
      ...standings,
      { carIdx: 9, position: 9, classPosition: 9, className: 'GT3' },
    ];
    const { d, calls } = deps({
      now: () => 1_000,
      aliases: () => ({ standings: wide, playerIdx: 4, cameraIdx: 7 }),
    });
    await rebuildOverlayMetrics(d);
    calls.length = 0;
    await rebuildOverlayMetrics({
      ...d,
      now: () => 2_000,
      aliases: () => ({ standings: wide, playerIdx: 4, cameraIdx: 9 }),
    });
    expect(calls).to.deep.equal(['car:9', 'driver:d9']);
  });

  it('uses the series evaluator for a series metric', async () => {
    const series = row(2, 'trend', { definition: { ...lapDef, shape: 'series', groupBy: 'lap' } });
    const { d } = deps({ loadMetrics: async () => [series] });
    await rebuildOverlayMetrics(d);
    const e = getMetricsSnapshot().entries.get(entryKey(2, { kind: 'car', id: 4 }));
    expect((e!.result as { points: unknown[] }).points).to.have.length(1);
  });

  it('leaves out metrics that are not offered, and drops one that is unexposed', async () => {
    let list = [row(1, 'pace'), row(2, null), row(3, 'x', { exposed: false })];
    const { d } = deps({ loadMetrics: async () => list });
    await rebuildOverlayMetrics(d);
    expect(getMetricsSnapshot().exposed.map((m) => m.id)).to.deep.equal([1]);
    list = [];
    await rebuildOverlayMetrics(d);
    expect(getMetricsSnapshot().exposed).to.deep.equal([]);
    expect(getMetricsSnapshot().entries.size).to.equal(0);
  });

  it('drops cached values of a metric that was edited', async () => {
    let list = [row(1, 'pace')];
    const { d, calls } = deps({ loadMetrics: async () => list, now: () => 1_000 });
    await rebuildOverlayMetrics(d);
    calls.length = 0;
    list = [row(1, 'pace', { updatedAt: 'u2' })];
    await rebuildOverlayMetrics({ ...d, now: () => 1_500 });
    expect(calls.length).to.be.greaterThan(0);
    expect([...getMetricsSnapshot().entries.values()].every((e) => e.stamp === 'u2')).to.equal(
      true,
    );
  });

  it('keeps the previous value, marked stale, when an evaluation fails', async () => {
    let fail = false;
    const { d } = deps({
      now: () => 1_000,
      evalValue: async () => {
        if (fail) throw new MetricError('timeout', 'slow');
        return { value: 92, samples: 3, partial: false, status: 'ok' };
      },
    });
    await rebuildOverlayMetrics(d);
    fail = true;
    await rebuildOverlayMetrics({ ...d, now: () => 20_000 });
    const e = getMetricsSnapshot().entries.get(entryKey(1, { kind: 'car', id: 4 }))!;
    expect([e.stale, (e.result as { value: number }).value]).to.deep.equal([true, 92]);
  });

  it('stops asking when the database is gone', async () => {
    let asked = 0;
    const { d } = deps({
      evalValue: async () => {
        asked++;
        throw new MetricError('unavailable', 'down');
      },
    });
    await rebuildOverlayMetrics(d);
    expect(asked).to.be.at.most(2); // one per worker, then both stop
  });

  it('caps the evaluations of one rebuild', async () => {
    const { d, calls } = deps({ maxEvaluations: 3 });
    await rebuildOverlayMetrics(d);
    expect(calls).to.have.length(3);
  });

  it('clears values and keeps the metric list when there is no session', async () => {
    const { d } = deps();
    await rebuildOverlayMetrics(d);
    await rebuildOverlayMetrics({ ...d, sessionKey: () => null });
    const s = getMetricsSnapshot();
    expect([s.sessionKey, s.entries.size, s.exposed.length]).to.deep.equal([null, 0, 1]);
  });

  it('keeps serving the old values, marked stale, when the metric list cannot be read', async () => {
    const { d } = deps();
    await rebuildOverlayMetrics(d);
    let err: unknown;
    try {
      await rebuildOverlayMetrics({
        ...d,
        loadMetrics: async () => {
          throw new Error('db down');
        },
      });
    } catch (e) {
      err = e;
    }
    expect(String(err)).to.contain('db down');
    expect([...getMetricsSnapshot().entries.values()].every((e) => e.stale)).to.equal(true);
  });
});
