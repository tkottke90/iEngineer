import { describe, it, beforeEach } from 'mocha';
import { expect } from 'chai';
import type { LapRecord, PitStopRecord } from '@iracing-engineer/types';
import { StrategyEngine } from '../../../src/analysis/strategy-engine.js';
import { liveFrame, sessionFrame, simulate, type LapSpec } from './sim.js';

const green = (n: number, lapTime = 90, burn = 2.5): LapSpec[] =>
  Array.from({ length: n }, () => ({ lapTime, burn }));

describe('StrategyEngine', () => {
  let laps: LapRecord[];
  let stops: PitStopRecord[];
  let engine: StrategyEngine;

  beforeEach(() => {
    laps = [];
    stops = [];
    engine = new StrategyEngine(
      {},
      { onLap: (l) => laps.push(l), onPitStop: (s) => stops.push(s) },
    );
    engine.startSession('123:0');
  });

  it('measures fuel per lap and lap time from steady green laps', () => {
    simulate(engine, green(5), { startFuel: 60, lapsRemain: (lc) => 30 - lc });
    // The lead-in (joined mid-lap) closes as a partial lap, then 5 full laps.
    expect(laps).to.have.length(6);
    expect(laps[0].exclusions).to.include('partial');
    expect(laps[0].validForFuel).to.equal(false);
    const valid = laps.filter((l) => l.validForFuel);
    expect(valid).to.have.length(5);
    for (const l of valid) {
      expect(l.fuelUsed!).to.be.closeTo(2.5, 0.05);
      expect(l.lapTime!).to.be.closeTo(90, 0.15);
    }
    const snap = engine.snapshot();
    expect(snap.fuel.perLapAverage!).to.be.closeTo(2.5, 0.05);
    expect(snap.fuel.confidence).to.equal('high');
    expect(snap.lapStats.average!).to.be.closeTo(90, 0.15);
    expect(snap.lapStats.trendPerLap!).to.be.closeTo(0, 0.05);
  });

  it('reports none-confidence and lists missing inputs before any valid lap', () => {
    const snap = engine.snapshot();
    expect(snap.fuel.confidence).to.equal('none');
    expect(snap.pit.recommendation.fuelNeeded).to.equal(null);
    expect(snap.pit.recommendation.missing).to.include('fuel level');
    expect(snap.pit.recommendation.missing.join(' ')).to.contain('fuel per lap');
  });

  it('does not let a refuel corrupt consumption and records the pit stop', () => {
    simulate(
      engine,
      [
        ...green(3),
        { lapTime: 100, burn: 2.5, pitAtEnd: true, refuelTo: 80 },
        { lapTime: 95, burn: 2.5, pitAtStart: true },
        ...green(3),
      ],
      { startFuel: 40, lapsRemain: (lc) => 40 - lc },
    );
    const inLap = laps.find((l) => l.exclusions.includes('in_lap'))!;
    expect(inLap.validForFuel).to.equal(false);
    expect(inLap.exclusions).to.include('refuel');
    const outLap = laps.find((l) => l.exclusions.includes('out_lap'))!;
    expect(outLap.validForFuel).to.equal(false);
    // Every fuel-valid lap is a clean 2.5 L — no negative or inflated burn.
    for (const l of laps.filter((x) => x.validForFuel)) {
      expect(l.fuelUsed!).to.be.closeTo(2.5, 0.05);
    }
    expect(stops).to.have.length(1);
    expect(stops[0].serviced).to.equal(true);
    expect(stops[0].fuelAdded!).to.be.greaterThan(40);
    expect(engine.snapshot().pit.lastStop).to.deep.equal(stops[0]);
  });

  it('excludes caution laps and data gaps from fuel and pace', () => {
    simulate(
      engine,
      [
        ...green(2),
        { lapTime: 120, burn: 1.2, caution: true },
        { lapTime: 90, burn: 2.5, gapSeconds: 3 },
        ...green(2),
      ],
      { startFuel: 60 },
    );
    const caution = laps.find((l) => l.exclusions.includes('caution'))!;
    expect(caution.validForFuel).to.equal(false);
    expect(caution.validForPace).to.equal(false);
    const gap = laps.find((l) => l.exclusions.includes('missing_data'))!;
    expect(gap.validForFuel).to.equal(false);
    expect(engine.snapshot().fuel.perLapAverage!).to.be.closeTo(2.5, 0.05);
  });

  it('records no lap from gated frames that lack the car fields', () => {
    // A closed in-car gate sends frames without LapCompleted or OnPitRoad.
    for (let i = 0; i < 100; i++) {
      engine.onLive(
        liveFrame({ ts: 1000 + i * 16, lapCompleted: null, onPitRoad: null, speed: null }),
        1000 + i * 16,
      );
    }
    expect(laps).to.have.length(0);
    expect(stops).to.have.length(0);
  });

  it('flags slow outlier laps for pace but keeps their fuel', () => {
    simulate(engine, [...green(4), { lapTime: 110, burn: 2.5 }, ...green(1)], { startFuel: 60 });
    const slow = laps.find((l) => l.lapTime! > 105)!;
    expect(slow.exclusions).to.include('outlier');
    expect(slow.validForPace).to.equal(false);
    expect(slow.validForFuel).to.equal(true);
    expect(engine.snapshot().lapStats.average!).to.be.closeTo(90, 0.15);
  });

  it('recommends fuel for a laps race and caps by tank capacity', () => {
    engine.setTankCapacity(60, 1);
    simulate(engine, green(6), { startFuel: 50, lapsRemain: (lc) => 30 - lc });
    const snap = engine.snapshot();
    const rec = snap.pit.recommendation;
    // 30 − 7 = 23 laps left; needed = 2.5 × 23.5 = 58.75; level ≈ 35
    expect(snap.fuel.raceLapsRemaining).to.equal(23);
    expect(rec.fuelNeeded!).to.be.closeTo(58.75, 0.3);
    expect(rec.canFinishWithoutStop).to.equal(false);
    expect(rec.suggestedAdd!).to.be.closeTo(58.75 - snap.fuel.level!, 0.3);
    expect(rec.needsAdditionalStops).to.equal(false);
    expect(rec.missing).to.deep.equal([]);

    engine.setTankCapacity(40, 1);
    const capped = engine.snapshot().pit.recommendation;
    expect(capped.needsAdditionalStops).to.equal(true);
    expect(capped.suggestedAdd!).to.be.closeTo(40 - snap.fuel.level!, 0.01);
  });

  it('estimates laps for a timed race from average lap time', () => {
    const start = 100;
    simulate(engine, green(4), { startFuel: 60, timeRemain: (t) => 1800 - (t - start) });
    const snap = engine.snapshot();
    expect(snap.fuel.raceLapsEstimated).to.equal(true);
    // ≈ (1800 − 361) / 90 → 16 laps (ceil)
    expect(snap.fuel.raceLapsRemaining).to.equal(16);
    expect(snap.pit.recommendation.assumptions.join(' ')).to.contain(
      'estimated from time remaining',
    );
    expect(snap.pit.recommendation.missing).to.include(
      'tank capacity (suggested fuel is not capped)',
    );
  });

  it('starts fresh on a new session and ignores frames with no session', () => {
    simulate(engine, green(3), { startFuel: 60 });
    expect(engine.snapshot().laps.length).to.be.greaterThan(0);
    engine.endSession();
    engine.onLive(liveFrame({ ts: 1, lapCompleted: 50, sessionTime: 1 }), 1);
    engine.onLive(liveFrame({ ts: 2, lapCompleted: 51, sessionTime: 2 }), 2);
    expect(engine.snapshot().laps).to.deep.equal([]);
    engine.startSession('123:1');
    expect(engine.snapshot().sessionKey).to.equal('123:1');
    expect(engine.snapshot().fuel.confidence).to.equal('none');
  });

  it('decodes pit service flags and reports data age', () => {
    engine.onSession(
      sessionFrame({ ts: 1000, fuelLevel: 20, pitSvFlags: 0x01 | 0x02 | 0x10, pitRepairLeft: 12 }),
      1000,
    );
    engine.onLive(liveFrame({ ts: 1000, pitSvFuel: 30 }), 1500);
    const snap = engine.snapshot(2000);
    expect(snap.pit.service.tiresRequested).to.deep.equal({
      lf: true,
      rf: true,
      lr: false,
      rr: false,
    });
    expect(snap.pit.service.fuelFill).to.equal(true);
    expect(snap.pit.service.pitSvFuel).to.equal(30);
    expect(snap.pit.service.repairLeft).to.equal(12);
    expect(snap.sessionAgeMs).to.equal(1000);
    expect(snap.liveAgeMs).to.equal(500);
  });

  it('keeps the shared fuel model in step (rolling lap time replaces the 90 s constant)', () => {
    simulate(engine, green(4, 120, 3), { startFuel: 60, timeRemain: () => 1200 });
    expect(engine.fuelModel.referenceLapTime()!).to.be.closeTo(120, 0.2);
    expect(engine.fuelModel.getSnapshot().burnRatePerLap).to.be.closeTo(3, 0.05);
  });
});
