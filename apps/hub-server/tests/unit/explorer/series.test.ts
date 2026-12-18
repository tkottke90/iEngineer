import { describe, it } from 'mocha';
import { expect } from 'chai';
import {
  assignStint,
  bucketPoints,
  computeIntervals,
  fractionalX,
  splitSegments,
  type RawSample,
} from '../../../src/explorer/series.js';
import type { ExplorerPoint } from '@iracing-engineer/types';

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

const sample = (carIdx: number, over: Partial<RawSample> = {}): RawSample => ({
  ts: 1000,
  carIdx,
  lap: 3,
  lapDistPct: 0.5,
  position: carIdx + 1,
  classPosition: carIdx + 1,
  gapToLeader: carIdx * 2,
  carClassId: 1,
  ...over,
});

describe('fractionalX', () => {
  it('is laps completed plus the fraction', () => {
    expect(fractionalX(3, 0.25)).to.equal(3.25);
  });
  it('has no x without a distance or a lap', () => {
    expect(fractionalX(3, null)).to.equal(null);
    expect(fractionalX(null, 0.4)).to.equal(null);
  });
  it('does not run backwards when the distance wraps before the lap counter', () => {
    // 3.99 then the distance wraps (0.01) while the counter still says 3.
    expect(fractionalX(3, 0.01, 3.99)).to.be.closeTo(4.01, 1e-9);
  });
  it('does not jump ahead when the counter increments before the distance wraps', () => {
    expect(fractionalX(4, 0.99, 3.97)).to.be.closeTo(3.99, 1e-9);
  });
  it('leaves an ordinary step alone', () => {
    expect(fractionalX(3, 0.55, 3.5)).to.equal(3.55);
  });
});

describe('assignStint', () => {
  const stints = [
    { stintNo: 1, startLap: 0, endLap: 10 },
    { stintNo: 2, startLap: 11, endLap: null },
  ];
  it('gives the in lap to the stint it ended', () => {
    // stint 1 ended at lap 10, the in lap completes as lap 11 (stint 2 starts there).
    expect(assignStint(11, stints)).to.deep.equal({ stintNo: 1, lapInStint: 11 });
  });
  it('numbers laps within the stint from 1', () => {
    expect(assignStint(1, stints)).to.deep.equal({ stintNo: 1, lapInStint: 1 });
    expect(assignStint(12, stints)).to.deep.equal({ stintNo: 2, lapInStint: 1 });
  });
  it('lets an open stint run without limit', () => {
    expect(assignStint(99, stints)).to.deep.equal({ stintNo: 2, lapInStint: 88 });
  });
  it('gives laps before the first stint to none', () => {
    expect(assignStint(0, stints)).to.equal(null);
  });
  it('stops a closed newest stint at its end lap', () => {
    expect(assignStint(15, [{ stintNo: 1, startLap: 0, endLap: 10 }])).to.equal(null);
  });
});

describe('computeIntervals', () => {
  it('measures the gap to the car one position ahead and behind', () => {
    const tick = [
      sample(0, { gapToLeader: 0 }),
      sample(1, { gapToLeader: 4.5 }),
      sample(2, { gapToLeader: 6 }),
    ];
    const r = computeIntervals(tick, 'overall');
    expect(r.get(1)).to.deep.equal({
      gapAhead: 4.5,
      gapBehind: 1.5,
      aheadCarIdx: 0,
      behindCarIdx: 2,
    });
  });
  it('has nothing ahead of the leader or behind the last car', () => {
    const r = computeIntervals(
      [sample(0, { gapToLeader: 0 }), sample(1, { gapToLeader: 3 })],
      'overall',
    );
    expect(r.get(0)).to.deep.equal({
      gapAhead: null,
      gapBehind: 3,
      aheadCarIdx: null,
      behindCarIdx: 1,
    });
    expect(r.get(1)!.gapBehind).to.equal(null);
  });
  it('is null, not 0, when either gap is missing', () => {
    const r = computeIntervals(
      [sample(0, { gapToLeader: 0 }), sample(1, { gapToLeader: null })],
      'overall',
    );
    expect(r.get(1)!.gapAhead).to.equal(null);
    expect(r.get(0)!.gapBehind).to.equal(null);
  });
  it('names the neighbour even when the gap is unknown', () => {
    const r = computeIntervals([sample(0), sample(1, { gapToLeader: null })], 'overall');
    expect(r.get(1)!.aheadCarIdx).to.equal(0);
  });
  it('skips cars with no position', () => {
    const r = computeIntervals([sample(0), sample(1, { position: null })], 'overall');
    expect(r.has(1)).to.equal(false);
  });
  it('uses class order within the same class only', () => {
    const tick = [
      sample(0, { position: 1, classPosition: 1, carClassId: 1, gapToLeader: 0 }),
      sample(1, { position: 2, classPosition: 1, carClassId: 2, gapToLeader: 2 }),
      sample(2, { position: 3, classPosition: 2, carClassId: 1, gapToLeader: 9 }),
    ];
    const r = computeIntervals(tick, 'class');
    expect(r.get(2)).to.deep.include({ aheadCarIdx: 0, gapAhead: 9 });
    expect(r.get(1)!.aheadCarIdx).to.equal(null);
  });
  it('clamps a disagreeing order to 0', () => {
    const r = computeIntervals(
      [sample(0, { gapToLeader: 5 }), sample(1, { gapToLeader: 4 })],
      'overall',
    );
    expect(r.get(1)!.gapAhead).to.equal(0);
  });
});

describe('bucketPoints', () => {
  it('means gaps and keeps the last position in a bucket', () => {
    const out = bucketPoints(
      [pt(1.01, { position: 5, gapToLeader: 10 }), pt(1.05, { position: 4, gapToLeader: 20 })],
      0.1,
    );
    expect(out).to.have.length(1);
    expect(out[0]).to.deep.include({ x: 1.05, position: 4, gapToLeader: 15 });
  });
  it('leaves a field null when no point in the bucket has it', () => {
    const out = bucketPoints([pt(1.01, { position: 5 }), pt(1.02, { position: 5 })], 0.1);
    expect(out[0].gapToLeader).to.equal(null);
  });
  it('ignores nulls when averaging', () => {
    const out = bucketPoints([pt(1.01, { gapAhead: 2 }), pt(1.02), pt(1.03, { gapAhead: 4 })], 0.1);
    expect(out[0].gapAhead).to.equal(3);
  });
  it('does not merge neighbouring buckets through floating point (2.2 and 2.3)', () => {
    const out = bucketPoints([pt(2.2), pt(2.3)], 0.1);
    expect(out.map((p) => p.x)).to.deep.equal([2.2, 2.3]);
  });
  it('makes one bucket per interval', () => {
    const out = bucketPoints([pt(1.01), pt(1.2), pt(1.31)], 0.1);
    expect(out.map((p) => p.x)).to.deep.equal([1.01, 1.2, 1.31]);
  });
});

describe('splitSegments', () => {
  it('breaks the line at a null instead of drawing 0', () => {
    const runs = splitSegments(
      [pt(1, { gapAhead: 1 }), pt(2, { gapAhead: null }), pt(3, { gapAhead: 3 })],
      (p) => p.gapAhead,
    );
    expect(runs).to.have.length(2);
    expect(runs.flat().every((p) => p.gapAhead !== 0)).to.equal(true);
  });
  it('returns no run for an all-null series', () => {
    expect(splitSegments([pt(1)], (p) => p.gapAhead)).to.deep.equal([]);
  });
});
