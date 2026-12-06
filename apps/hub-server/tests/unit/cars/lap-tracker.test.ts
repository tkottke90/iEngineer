import { describe, it } from 'mocha';
import { expect } from 'chai';
import { CarLapTracker } from '../../../src/cars/lap-tracker.js';

const drv = (id: string | null) => () => id;
const at = (lap: number, now: number, onPitRoad = false, lastLapTime = 90) => ({
  lap,
  lastLapTime,
  onPitRoad,
  now,
});

describe('CarLapTracker', () => {
  it('records a lap per increase and never the baseline', () => {
    const t = new CarLapTracker('k');
    expect(t.onCar(1, at(4, 0), true, drv('a')).laps).to.have.length(0);
    const out = t.onCar(1, at(5, 1000, false, 91.5), true, drv('a'));
    expect(out.laps).to.have.length(1);
    expect(out.laps[0]).to.include({
      carIdx: 1,
      lap: 5,
      lapTime: 91.5,
      driverId: 'a',
      validForPace: true,
    });
  });

  it('treats a missing lap time as null and not pace-valid', () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(0, 0), true, drv('a'));
    const l = t.onCar(1, at(1, 1000, false, 0), true, drv('a')).laps[0];
    expect(l.lapTime).to.equal(null);
    expect(l.validForPace).to.equal(false);
  });

  it('builds a pit stop from entry and exit with null rich columns', () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(3, 0), true, drv('a'));
    expect(t.onCar(1, at(3, 10_000, true), true, drv('a')).pitEntered).to.equal(true);
    const out = t.onCar(1, at(3, 50_000, false), true, drv('b'));
    expect(out.pitExited).to.equal(true);
    expect(out.pitStops[0]).to.include({
      carIdx: 1,
      lap: 3,
      driverId: 'a',
      durationS: 40,
      serviced: null,
      fuelAdded: null,
    });
  });

  it('holds the out-lap until the swap window closes, then writes it once', () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(3, 0), true, drv('a'));
    t.onCar(1, at(3, 1000, true), true, drv('a'));
    t.onCar(1, at(3, 2000, false), true, drv('a'));
    let who = 'a'; // the YAML catches up mid out-lap
    const out1 = t.onCar(1, at(4, 90_000), true, () => who);
    expect(out1.laps, 'out-lap held').to.have.length(0);
    who = 'b';
    const out2 = t.onCar(1, at(5, 180_000), true, () => who);
    expect(out2.laps.map((l) => [l.lap, l.driverId, l.exclusions])).to.deep.equal([
      [4, 'b', ['out_lap']],
      [5, 'b', []],
    ]);
  });

  it('flushes a held lap on pit entry', () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(3, 0, true), true, drv('a'));
    t.onCar(1, at(3, 1000, false), true, drv('a'));
    t.onCar(1, at(4, 90_000), true, drv('a'));
    const out = t.onCar(1, at(4, 100_000, true), true, drv('a'));
    expect(out.laps.map((l) => l.lap)).to.deep.equal([4]);
  });

  it('advances state without returning records when not emitting', () => {
    const t = new CarLapTracker('k');
    t.onCar(0, at(1, 0), false, drv('a'));
    expect(t.onCar(0, at(2, 1000), false, drv('a')).laps).to.have.length(0);
    // Emitting again does not replay the laps it skipped.
    const out = t.onCar(0, at(3, 2000), true, drv('a'));
    expect(out.laps.map((l) => l.lap)).to.deep.equal([3]);
  });
});
