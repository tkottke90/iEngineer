import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CarLapTracker } from './car-lap-tracker.js';

const drv = (id: string | null) => () => id;
const at = (lap: number, now: number, onPitRoad = false, lastLapTime = 90) => ({
  lap,
  lastLapTime,
  onPitRoad,
  now,
});

describe('CarLapTracker', () => {
  it(`records a lap per increase and never the baseline ${TestTypes.UNIT}`, () => {
    const t = new CarLapTracker('k');
    expect(t.onCar(1, at(4, 0), drv('a')).laps).to.have.length(0);
    const out = t.onCar(1, at(5, 1000, false, 91.5), drv('a'));
    expect(out.laps).to.have.length(1);
    expect(out.laps[0]).to.include({
      carIdx: 1,
      lap: 5,
      lapTime: 91.5,
      driverId: 'a',
      validForPace: true,
    });
  });

  it(`treats a missing lap time as null and not pace-valid ${TestTypes.UNIT}`, () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(0, 0), drv('a'));
    const l = t.onCar(1, at(1, 1000, false, 0), drv('a')).laps[0];
    expect(l.lapTime).to.equal(null);
    expect(l.validForPace).to.equal(false);
  });

  it(`builds a pit stop from entry and exit with null rich columns ${TestTypes.UNIT}`, () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(3, 0), drv('a'));
    expect(t.onCar(1, at(3, 10_000, true), drv('a')).pitEntered).to.equal(true);
    const out = t.onCar(1, at(3, 50_000, false), drv('b'));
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

  it(`holds the out-lap until the swap window closes, then writes it once ${TestTypes.UNIT}`, () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(3, 0), drv('a'));
    t.onCar(1, at(3, 1000, true), drv('a'));
    t.onCar(1, at(3, 2000, false), drv('a'));
    let who = 'a'; // the YAML catches up mid out-lap
    const out1 = t.onCar(1, at(4, 90_000), () => who);
    expect(out1.laps, 'out-lap held').to.have.length(0);
    who = 'b';
    const out2 = t.onCar(1, at(5, 180_000), () => who);
    expect(out2.laps.map((l) => [l.lap, l.driverId, l.exclusions])).to.deep.equal([
      [4, 'b', ['out_lap']],
      [5, 'b', []],
    ]);
  });

  it(`flushes a held lap on pit entry ${TestTypes.UNIT}`, () => {
    const t = new CarLapTracker('k');
    t.onCar(1, at(3, 0, true), drv('a'));
    t.onCar(1, at(3, 1000, false), drv('a'));
    t.onCar(1, at(4, 90_000), drv('a'));
    const out = t.onCar(1, at(4, 100_000, true), drv('a'));
    expect(out.laps.map((l) => l.lap)).to.deep.equal([4]);
  });
});
