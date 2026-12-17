// Ported from apps/hub-server/tests/unit/explorer/slice.test.ts.
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import type {
  ExplorerLap,
  ExplorerPoint,
  ExplorerSnapshot,
  ExplorerStint,
} from '@iracing-engineer/types';
import { parseParams } from './explorer-params.utils.js';
import { DEFAULT_MAX_LINES, sliceSnapshot } from './explorer-slice.utils.js';

const pt = (x: number, over: Partial<ExplorerPoint> = {}): ExplorerPoint => ({
  x,
  position: null,
  classPosition: null,
  gapToLeader: null,
  gapAhead: null,
  gapBehind: null,
  aheadCarIdx: null,
  behindCarIdx: null,
  classGapAhead: null,
  classGapBehind: null,
  classAheadCarIdx: null,
  classBehindCarIdx: null,
  ...over,
});

const stint = (stintNo: number, startLap: number, endLap: number | null, driver = 'A'): ExplorerStint => ({
  carIdx: 0,
  stintNo,
  driverId: driver,
  startedAt: new Date(1_700_000_000_000 + stintNo * 1000).toISOString(),
  endedAt: null,
  startLap,
  endLap,
});

const lap = (n: number, stintNo: number, lapInStint: number, over: Partial<ExplorerLap> = {}): ExplorerLap => ({
  carIdx: 0,
  lap: n,
  stintNo,
  lapInStint,
  driverId: 'A',
  lapTime: 90 + n,
  fuelUsed: 2.5,
  flags: [],
  ...over,
});

const snap = (over: Partial<ExplorerSnapshot> = {}): ExplorerSnapshot => ({
  sessionKey: 'k',
  live: true,
  stale: false,
  builtAt: '2026-12-06T12:00:00.000Z',
  cars: [
    { carIdx: 0, carNumber: '7', teamName: null, carClassId: 1, carClassName: 'GT3' },
    { carIdx: 1, carNumber: '8', teamName: null, carClassId: 1, carClassName: 'GT3' },
  ],
  drivers: [],
  stints: [stint(1, 0, 3), stint(2, 4, null, 'B')],
  occupancy: [],
  pitStops: [],
  laps: [
    lap(1, 1, 1),
    lap(2, 1, 2, { lapTime: null }),
    lap(3, 1, 3),
    lap(4, 1, 4, { flags: ['in_lap'] }),
    lap(5, 2, 1, { driverId: 'B' }),
  ],
  series: [{ carIdx: 0, points: [pt(0.5, { gapAhead: 2 }), pt(1.5, { gapAhead: null }), pt(4.5, { gapAhead: 3, aheadCarIdx: 1 })] }],
  ...over,
});

const req = { cars: [0], drivers: [] as string[], point: 'lap_time' as const, axis: 'session' as const, scope: 'overall' as const };

describe('sliceSnapshot', () => {
  it(`draws a lap with no time as a null, not zero ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), req);
    const ys = s.lines[0].points.map((p) => p.y);
    expect(ys).to.deep.equal([91, null, 93, 94, 95]);
  });

  it(`keeps lap flags so the chart can hollow them out ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), req);
    expect(s.lines[0].points[3].flags).to.deep.equal(['in_lap']);
  });

  it(`puts each stint on its own line starting at lap 1 on the stint axis ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), { ...req, axis: 'stint' });
    const byStint = Object.fromEntries(s.lines.map((l) => [l.stintNo, l.points.map((p) => p.x)]));
    expect(byStint).to.deep.equal({ 1: [1, 2, 3, 4], 2: [1] });
  });

  it(`limits stint lines to the chosen drivers ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), { ...req, axis: 'stint', drivers: ['B'] });
    expect(s.lines.map((l) => l.driverId)).to.deep.equal(['B']);
  });

  it(`caps stint lines, newest first, and says how many are hidden ${TestTypes.UNIT}`, () => {
    const stints = Array.from({ length: 15 }, (_, i) => stint(i + 1, i * 2, i * 2 + 2));
    const laps = stints.flatMap((s) => [lap((s.startLap as number) + 1, s.stintNo, 1)]);
    const s = sliceSnapshot(snap({ stints, laps }), { ...req, axis: 'stint' });
    expect(s.lines).to.have.length(DEFAULT_MAX_LINES);
    expect(s.hiddenLines).to.equal(3);
    expect(s.lines[0].stintNo).to.equal(15);
  });

  it(`measures gap to the car ahead with the neighbour named, nulls kept ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), { ...req, point: 'gap_ahead' });
    expect(s.lines[0].points).to.deep.equal([
      { x: 0.5, y: 2 },
      { x: 1.5, y: null },
      { x: 4.5, y: 3, otherCarIdx: 1 },
    ]);
  });

  it(`offsets samples by the stint start on the stint axis ${TestTypes.UNIT}`, () => {
    // x 4.5 is during lap 5, the second stint (starts after lap 4): 4.5 - 4 = 0.5
    const s = sliceSnapshot(snap(), { ...req, point: 'gap_ahead', axis: 'stint' });
    const second = s.lines.find((l) => l.stintNo === 2)!;
    expect(second.points.map((p) => p.x)).to.deep.equal([0.5]);
  });

  it(`selects only the asked cars, and none that do not exist ${TestTypes.UNIT}`, () => {
    expect(sliceSnapshot(snap(), { ...req, cars: [1, 99] }).selectedCars).to.deep.equal([1]);
  });

  it(`leaves another car's fuel as a gap, never 0 ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), { ...req, point: 'fuel_used', allowedCars: new Set([1]) });
    expect(s.lines[0].points.map((p) => p.y)).to.deep.equal([null, null, null, null, null]);
  });

  it(`keeps the caller's own car's fuel ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), { ...req, point: 'fuel_used', allowedCars: new Set([0]) });
    expect(s.lines[0].points.map((p) => p.y)).to.deep.equal([2.5, 2.5, 2.5, 2.5, 2.5]);
  });

  it(`keeps another car's lap times, which are field data ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap(), { ...req, allowedCars: new Set([1]) });
    expect(s.lines[0].points.map((p) => p.y)).to.deep.equal([91, null, 93, 94, 95]);
  });

  it(`blanks another car's pit service and keeps its stop ${TestTypes.UNIT}`, () => {
    const stop = (carIdx: number) => ({
      carIdx,
      driverId: 'A',
      lap: 4,
      enteredAt: '2026-12-06T12:00:00.000Z',
      durationS: 31.5,
      fuelAdded: 40,
      repairLeftAtEntry: 2,
    });
    const s = sliceSnapshot(snap({ pitStops: [stop(0), stop(1)] }), {
      ...req,
      cars: [0, 1],
      allowedCars: new Set([0]),
    });
    expect(s.pitStops).to.deep.equal([stop(0), { ...stop(1), fuelAdded: null, repairLeftAtEntry: null }]);
  });

  it(`carries the stale flag and age through ${TestTypes.UNIT}`, () => {
    const s = sliceSnapshot(snap({ stale: true }), req);
    expect(s.stale).to.equal(true);
    expect(s.builtAt).to.equal('2026-12-06T12:00:00.000Z');
  });
});

describe('parseParams', () => {
  it(`falls back to defaults for anything unknown or out of range ${TestTypes.UNIT}`, () => {
    const p = parseParams({ point: 'nonsense', axis: 'x', cars: 'a,-1,3,1000', metric: '-4', lines: '9999' });
    expect(p).to.deep.include({ point: 'lap_time', axis: 'session', metric: null, maxLines: 60 });
    expect(p.cars).to.deep.equal([3]);
  });
  it(`reads a full selection ${TestTypes.UNIT}`, () => {
    const p = parseParams({ session: 'k:1', cars: '0,2', drivers: 'A,B', point: 'gap_behind', axis: 'stint', scope: 'class', metric: '7' });
    expect(p).to.deep.equal({
      session: 'k:1',
      cars: [0, 2],
      drivers: ['A', 'B'],
      point: 'gap_behind',
      axis: 'stint',
      scope: 'class',
      metric: 7,
      maxLines: null,
    });
  });
});
