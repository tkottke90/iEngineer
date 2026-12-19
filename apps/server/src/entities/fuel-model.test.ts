import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { FuelModelEngine } from './fuel-model.js';

/** Feeds `laps` green laps of `burn` litres from `startFuel`, each `lapTime` seconds. */
function feed(
  engine: FuelModelEngine,
  laps: number,
  opts: { startFuel?: number; burn?: number; lapTime?: number } = {},
): void {
  const burn = opts.burn ?? 2.8;
  let fuel = opts.startFuel ?? 45.0;
  for (let i = 0; i < laps; i++) {
    engine.onLapCompletion(fuel, fuel - burn, opts.lapTime ?? 90, false, false);
    fuel -= burn;
  }
}

describe('FuelModelEngine', () => {
  let engine: FuelModelEngine;

  beforeEach(() => {
    engine = new FuelModelEngine({ windowSize: 5 });
  });

  it(`should report low confidence after 1 lap (FR-012) ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(45.0, 42.2, 90, false, false);
    const snap = engine.getSnapshot();
    expect(snap.confidenceLevel).to.equal('low');
  });

  it(`should report medium confidence after 3 laps ${TestTypes.UNIT}`, () => {
    feed(engine, 3);
    expect(engine.getSnapshot().confidenceLevel).to.equal('medium');
  });

  it(`should report high confidence after 5 laps ${TestTypes.UNIT}`, () => {
    feed(engine, 5);
    expect(engine.getSnapshot().confidenceLevel).to.equal('high');
  });

  describe('after 5 laps at 2.8 L/lap (SC-002/FR-013)', () => {
    beforeEach(() => {
      feed(engine, 5);
    });

    it(`should measure the burn rate within ±0.05 L ${TestTypes.UNIT}`, () => {
      engine.setSessionContext({ lapsRemaining: 10, timeRemaining: null });
      const snap = engine.getSnapshot();
      expect(snap.burnRatePerLap).to.be.within(2.8 - 0.05, 2.8 + 0.05);
    });

    it(`should report a good surplus with a lap buffer when 10 laps remain ${TestTypes.UNIT}`, () => {
      // With 10 laps remaining at 2.8 each = 28L needed; remaining fuel ≈ 31L
      engine.setSessionContext({ lapsRemaining: 10, timeRemaining: null });
      const snap = engine.getSnapshot();
      expect(snap.summary).to.include('lap');
      expect(snap.fuelDeficit).to.be.lessThan(0); // surplus
      expect(snap.summary.toLowerCase()).to.include('good');
      expect(snap.summary).to.include('-lap buffer');
    });

    it(`should report tight when the remaining laps use exactly the fuel left ${TestTypes.UNIT}`, () => {
      engine.setSessionContext({
        lapsRemaining: Math.round((45 - 5 * 2.8) / 2.8),
        timeRemaining: null,
      });
      expect(engine.getSnapshot().summary.toLowerCase()).to.include('tight');
    });

    it(`should report critical when the remaining laps need more fuel than is left ${TestTypes.UNIT}`, () => {
      engine.setSessionContext({ lapsRemaining: 20, timeRemaining: null }); // way more laps than fuel
      expect(engine.getSnapshot().summary.toLowerCase()).to.include('critical');
    });

    it(`should use the time template when laps remaining is null (FR-015) ${TestTypes.UNIT}`, () => {
      // -1 signals time-based race
      engine.setSessionContext({ lapsRemaining: null, timeRemaining: 900 }); // 15 min remaining
      const snap = engine.getSnapshot();
      expect(snap.lapsRemaining).to.be.null;
      expect(snap.timeRemaining).to.not.be.null;
      expect(snap.summary).to.include('minute');
      expect(snap.summary).to.include('-minute buffer');
    });
  });

  it(`should exclude out laps and in laps from the rolling average (FR-012) ${TestTypes.UNIT}`, () => {
    // Inject 2 normal laps + 1 outlap at different burn rate + 1 inlap at different burn rate
    engine.onLapCompletion(45.0, 42.2, 90, false, false); // burn 2.8
    engine.onLapCompletion(42.2, 39.4, 90, false, false); // burn 2.8
    engine.onLapCompletion(39.4, 30.0, 120, true, false); // outlap (should be excluded)
    engine.onLapCompletion(30.0, 20.0, 100, false, true); // inlap (should be excluded)
    engine.setSessionContext({ lapsRemaining: 5, timeRemaining: null });
    const snap = engine.getSnapshot();
    // Average should still be ~2.8, not distorted by outlap/inlap
    expect(snap.burnRatePerLap).to.be.within(2.8 - 0.1, 2.8 + 0.1);
  });

  it(`should keep the average intact across a refuel at pit exit (FR-014) ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(45.0, 42.2, 90, false, false);
    engine.onLapCompletion(42.2, 39.4, 90, false, false);
    // Simulate pit stop refuel
    engine.onPitExit(55.0);
    // More laps after refuel
    engine.onLapCompletion(55.0, 52.2, 90, false, false);
    engine.setSessionContext({ lapsRemaining: 5, timeRemaining: null });
    const snap = engine.getSnapshot();
    expect(snap.burnRatePerLap).to.be.within(2.8 - 0.1, 2.8 + 0.1);
    expect(snap.fuelRemaining).to.be.greaterThan(0);
  });

  describe('live snapshot figures', () => {
    // 5 laps of 2.5 L from 50 L leave 37.5 L: binary-exact, so values compare exactly.
    it(`should report an unknown status before any lap ${TestTypes.UNIT}`, () => {
      expect(engine.getSnapshot()).to.include({
        burnRatePerLap: null,
        burnRateConfidence: 0,
        fuelRemaining: null,
        fuelToFinish: null,
        fuelDeficit: null,
        lapsRemaining: null,
        timeRemaining: null,
        confidenceLevel: 'low',
        dataSource: 'live',
        summary: 'Fuel status unknown — no lap data yet',
      });
    });

    it(`should report a lap buffer for a lap race with a surplus ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5 });
      engine.setSessionContext({ lapsRemaining: 10, timeRemaining: null });
      expect(engine.getSnapshot()).to.include({
        burnRatePerLap: 2.5,
        burnRateConfidence: 1,
        fuelRemaining: 37.5,
        lapsRemaining: 15,
        fuelToFinish: 25,
        fuelDeficit: -12.5,
        summary: 'Fuel is good — 15 laps remaining on current load. 5-lap buffer',
      });
    });

    it(`should report a zero buffer for a lap race with exactly enough fuel ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5 });
      engine.setSessionContext({ lapsRemaining: 15, timeRemaining: null });
      expect(engine.getSnapshot()).to.include({
        fuelDeficit: 0,
        summary: 'Fuel tight — 15 laps remaining on current load. 0-lap buffer',
      });
    });

    it(`should report the lap buffer needed for a lap race short of fuel ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5 });
      engine.setSessionContext({ lapsRemaining: 20, timeRemaining: null });
      expect(engine.getSnapshot()).to.include({
        fuelToFinish: 50,
        fuelDeficit: 12.5,
        summary: 'Fuel critical — 15 laps remaining on current load. 5-lap buffer needed',
      });
    });

    it(`should round a part-lap shortfall up to the next whole lap ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5 });
      engine.setSessionContext({ lapsRemaining: 17.3, timeRemaining: null });

      expect(engine.getSnapshot().summary).to.equal(
        'Fuel critical — 15 laps remaining on current load. 3-lap buffer needed',
      );
    });

    it(`should report an exact whole-lap shortfall as it is ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5 });
      engine.setSessionContext({ lapsRemaining: 17, timeRemaining: null });

      expect(engine.getSnapshot().summary).to.equal(
        'Fuel critical — 15 laps remaining on current load. 2-lap buffer needed',
      );
    });

    it(`should round a part-lap surplus down to the whole laps it covers ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5 });
      engine.setSessionContext({ lapsRemaining: 12.3, timeRemaining: null });

      expect(engine.getSnapshot().summary).to.equal(
        'Fuel is good — 15 laps remaining on current load. 2-lap buffer',
      );
    });

    it(`should report a minute buffer for a timed race with a surplus ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5, lapTime: 60 });
      engine.setSessionContext({ lapsRemaining: null, timeRemaining: 600 });
      expect(engine.getSnapshot()).to.include({
        lapsRemaining: null,
        timeRemaining: 900,
        fuelToFinish: 25,
        fuelDeficit: -12.5,
        summary: 'Fuel is good — 5-minute buffer',
      });
    });

    it(`should report the minute shortfall for a timed race short of fuel ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5, lapTime: 60 });
      engine.setSessionContext({ lapsRemaining: null, timeRemaining: 1200 });
      expect(engine.getSnapshot()).to.include({
        fuelDeficit: 12.5,
        summary: 'Fuel critical — short by 5-minute buffer',
      });
    });

    it(`should report the fuel but no figures derived from the burn rate when no lap has been timed ${TestTypes.UNIT}`, () => {
      engine.setCurrentFuel(30);
      engine.setSessionContext({ lapsRemaining: 10, timeRemaining: null });
      expect(engine.getSnapshot()).to.include({
        burnRatePerLap: null,
        fuelRemaining: 30,
        fuelToFinish: null,
        fuelDeficit: null,
        lapsRemaining: null,
        summary: 'Fuel status unknown — no lap data yet',
      });
    });

    it(`should report an unknown race length when neither laps nor time remaining is known ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5 });
      expect(engine.getSnapshot()).to.include({
        burnRatePerLap: 2.5,
        fuelRemaining: 37.5,
        fuelToFinish: null,
        fuelDeficit: null,
        lapsRemaining: null,
        summary: 'Fuel status unknown — race length unknown',
      });
    });

    it(`should report the time the current load lasts when the race length is unknown ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5, lapTime: 60 });
      expect(engine.getSnapshot().timeRemaining).to.equal(900);
    });

    it(`should report an unknown race length for a timed race without a reference lap time ${TestTypes.UNIT}`, () => {
      feed(engine, 5, { startFuel: 50, burn: 2.5, lapTime: 0 });
      engine.setSessionContext({ lapsRemaining: null, timeRemaining: 600 });
      expect(engine.getSnapshot()).to.include({
        fuelToFinish: null,
        fuelDeficit: null,
        timeRemaining: null,
        summary: 'Fuel status unknown — race length unknown',
      });
    });

    it(`should average only the newest windowSize burns ${TestTypes.UNIT}`, () => {
      engine = new FuelModelEngine({ windowSize: 2 });
      engine.onLapCompletion(50, 46, 90, false, false);
      engine.onLapCompletion(46, 44, 90, false, false);
      engine.onLapCompletion(44, 42, 90, false, false);
      expect(engine.getSnapshot().burnRatePerLap).to.equal(2);
    });

    it(`should ignore a lap whose fuel did not fall ${TestTypes.UNIT}`, () => {
      engine.onLapCompletion(40, 42, 90, false, false);
      expect(engine.getSnapshot()).to.include({ burnRatePerLap: null, fuelRemaining: 42 });
    });

    it(`should report the latest level set between laps as the fuel remaining ${TestTypes.UNIT}`, () => {
      feed(engine, 1, { startFuel: 50, burn: 2.5 });
      engine.setCurrentFuel(46);
      expect(engine.getSnapshot().fuelRemaining).to.equal(46);
    });
  });

  describe('referenceLapTime', () => {
    it(`should return null before any lap ${TestTypes.UNIT}`, () => {
      expect(engine.referenceLapTime()).to.equal(null);
    });

    it(`should return the rolling average of positive lap times ${TestTypes.UNIT}`, () => {
      engine.onLapCompletion(50, 47.5, 90, false, false);
      engine.onLapCompletion(47.5, 45, 100, false, false);
      engine.onLapCompletion(45, 42.5, 0, false, false);
      expect(engine.referenceLapTime()).to.equal(95);
    });

    it(`should return the override when one is set ${TestTypes.UNIT}`, () => {
      engine.onLapCompletion(50, 47.5, 90, false, false);
      engine.setReferenceLapTime(120);
      expect(engine.referenceLapTime()).to.equal(120);
    });

    it(`should fall back to the rolling average when the override is cleared with null ${TestTypes.UNIT}`, () => {
      engine.onLapCompletion(50, 47.5, 90, false, false);
      engine.setReferenceLapTime(120);
      engine.setReferenceLapTime(null);
      expect(engine.referenceLapTime()).to.equal(90);
    });

    it(`should ignore a non-positive override ${TestTypes.UNIT}`, () => {
      engine.onLapCompletion(50, 47.5, 90, false, false);
      engine.setReferenceLapTime(0);
      expect(engine.referenceLapTime()).to.equal(90);
    });
  });

  it(`should forget laps, fuel, override and session context on reset ${TestTypes.UNIT}`, () => {
    feed(engine, 5, { startFuel: 50, burn: 2.5 });
    engine.setReferenceLapTime(120);
    engine.setSessionContext({ lapsRemaining: 10, timeRemaining: null });
    engine.reset();
    expect(engine.referenceLapTime()).to.equal(null);
    expect(engine.getSnapshot()).to.include({
      burnRatePerLap: null,
      fuelRemaining: null,
      lapsRemaining: null,
      confidenceLevel: 'low',
    });
  });

  describe('observer mode', () => {
    it(`should estimate from the fallback defaults without a car class ${TestTypes.UNIT}`, () => {
      engine = new FuelModelEngine({ mode: 'observer' });
      expect(engine.getSnapshot()).to.deep.equal({
        burnRatePerLap: 3,
        burnRateConfidence: 0.3,
        fuelRemaining: 60,
        lapsRemaining: 20,
        fuelToFinish: null,
        fuelDeficit: null,
        confidenceLevel: 'low',
        dataSource: 'estimated',
        lapsSinceCalibration: 0,
        summary: 'Estimated fuel: ~60.0L (observer mode)',
        timeRemaining: null,
      });
    });

    it(`should estimate from the car class defaults when the class is known ${TestTypes.UNIT}`, () => {
      engine = new FuelModelEngine({ mode: 'observer', carClassId: 4074 });
      expect(engine.getSnapshot()).to.include({
        burnRatePerLap: 3.2,
        fuelRemaining: 120,
        lapsRemaining: 37,
        summary: 'Estimated fuel: ~120.0L (observer mode)',
      });
    });

    it(`should subtract the default burn for each completed lap ${TestTypes.UNIT}`, () => {
      engine = new FuelModelEngine({ mode: 'observer' });
      feed(engine, 2, { startFuel: 50, burn: 2.5 });
      expect(engine.getSnapshot()).to.include({ fuelRemaining: 54, lapsRemaining: 18 });
    });
  });
});
