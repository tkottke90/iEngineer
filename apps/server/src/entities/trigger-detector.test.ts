import { expect } from 'chai';
import type { Condition } from '@iracing-engineer/types';
import { SessionFlags } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { hasNoData, TriggerDetector, type Observation } from './trigger-detector.js';

const car = (over: Partial<NonNullable<Observation['car']>> = {}) => ({
  onPitRoad: false,
  trackSurface: 3,
  status: 'racing' as const,
  ...over,
});

const base: Observation = {
  car: car(),
  repairSeconds: 0,
  flags: 0,
  phase: 'Racing',
  precipitation: 0,
  declaredWet: false,
};

/** Feeds one observation a second and returns what fired at each. */
function run(condition: Condition, steps: (Partial<Observation> | null)[]): number[] {
  const detector = new TriggerDetector();
  const fired: number[] = [];
  steps.forEach((step, i) => {
    const o = step && { ...base, ...step };
    if (detector.update([condition], o, i * 1000).length) fired.push(i);
  });
  return fired;
}

const pit = { car: car({ onPitRoad: true }) };
const towed = { car: car({ status: 'towing', trackSurface: -1 }) };
const towedStall = { car: car({ status: 'towing', trackSurface: 1, onPitRoad: true }) };
const garage = { car: car({ status: 'out', trackSurface: -1 }) };

describe('TriggerDetector', () => {
  it(`fires a pit entry once it has held, from the track only ${TestTypes.UNIT}`, () => {
    expect(run({ type: 'pit_enter' }, [{}, pit, pit, pit])).to.deep.equal([2]);
    expect(run({ type: 'pit_enter' }, [pit, pit, pit])).to.deep.equal([]);
    expect(run({ type: 'pit_enter' }, [{}, pit, {}, {}])).to.deep.equal([]);
    expect(run({ type: 'pit_enter' }, [garage, pit, pit])).to.deep.equal([]);
  });

  it(`never reads a tow as a pit entry, and leaving the stall as a pit exit ${TestTypes.UNIT}`, () => {
    const steps = [{}, towed, towedStall, towedStall, pit, pit, {}, {}];
    expect(run({ type: 'pit_enter' }, steps)).to.deep.equal([]);
    expect(run({ type: 'tow' }, steps)).to.deep.equal([1]);
    expect(run({ type: 'pit_leave' }, steps)).to.deep.equal([7]);
  });

  it(`tells the stall from pit road, and never reads a tow as arriving in it ${TestTypes.UNIT}`, () => {
    const lane = { car: car({ onPitRoad: true, trackSurface: 2 }) };
    const stall = { car: car({ onPitRoad: true, trackSurface: 1 }) };
    const stop = [{}, lane, lane, stall, stall, lane, lane, {}, {}];
    expect(run({ type: 'pit_enter' }, stop)).to.deep.equal([2]);
    expect(run({ type: 'stall_enter' }, stop)).to.deep.equal([4]);
    expect(run({ type: 'stall_leave' }, stop)).to.deep.equal([6]);
    expect(run({ type: 'pit_leave' }, stop)).to.deep.equal([8]);
    const tow = [{}, towed, towedStall, towedStall, lane, lane];
    expect(run({ type: 'stall_enter' }, tow)).to.deep.equal([]);
    expect(run({ type: 'stall_leave' }, tow)).to.deep.equal([5]);
  });

  it(`fires repairs over the threshold once per stop ${TestTypes.UNIT}`, () => {
    const condition: Condition = { type: 'repairs', seconds: 30 };
    const damaged = { ...pit, repairSeconds: 60 };
    expect(run(condition, [{}, pit, damaged, damaged, pit, damaged])).to.deep.equal([2]);
    expect(run(condition, [{}, damaged, pit, {}, damaged])).to.deep.equal([1, 4]);
    expect(run(condition, [damaged, damaged])).to.deep.equal([]);
    expect(run(condition, [{}, { ...pit, repairSeconds: 30 }])).to.deep.equal([]);
  });

  it(`fires green only on the return from a caution ${TestTypes.UNIT}`, () => {
    const caution = { phase: 'Caution' as const };
    expect(run({ type: 'green' }, [{ phase: 'Formation' }, {}, {}, {}])).to.deep.equal([]);
    expect(run({ type: 'green' }, [{}, caution, caution, {}, {}])).to.deep.equal([4]);
  });

  it(`reads flags and weather after their hold, and nothing from missing data ${TestTypes.UNIT}`, () => {
    const white = { flags: SessionFlags.white };
    expect(run({ type: 'white' }, [{}, white, white])).to.deep.equal([2]);
    const rain = Array.from({ length: 32 }, (_, i) => (i ? { precipitation: 0.2 } : {}));
    expect(run({ type: 'rain_start' }, rain)).to.deep.equal([31]);
    expect(run({ type: 'wet' }, [{ declaredWet: null }, { declaredWet: true }])).to.deep.equal([]);
    expect(hasNoData({ type: 'wet' }, { ...base, declaredWet: null })).to.equal(true);
    expect(hasNoData({ type: 'tow' }, null)).to.equal(true);
  });
});
