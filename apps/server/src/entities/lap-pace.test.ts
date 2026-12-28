import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { LapPace, type PaceInput } from './lap-pace.js';

describe('LapPace', () => {
  let pace: LapPace;
  let now: number;

  beforeEach(() => {
    pace = new LapPace();
    now = 0;
  });

  const frame = (lap: number, o: Partial<PaceInput> = {}) =>
    pace.onCar(1, {
      lap,
      lastLapTime: 0,
      onPitRoad: false,
      caution: false,
      now: (now += 10_000),
      ...o,
    });

  /** Crosses the line into `lap`, then reads the finished lap's time once it has settled. */
  const finish = (lap: number, time: number, o: Partial<PaceInput> = {}) => {
    frame(lap, o);
    return frame(lap, { lastLapTime: time });
  };

  /** Seen for the first time on lap 0, then across the line: lap 2 is the first clean one in progress. */
  const warmUp = () => {
    frame(0);
    frame(1);
  };

  it(`ignores the lap a car was first seen on ${TestTypes.UNIT}`, () => {
    frame(0);
    expect(finish(1, 90)).to.deep.equal({ paceAvg: null, paceLaps: 0 });
  });

  it(`averages the newest five clean laps ${TestTypes.UNIT}`, () => {
    warmUp();
    expect(finish(2, 100)).to.deep.equal({ paceAvg: 100, paceLaps: 1 });
    [101, 102, 103, 104].forEach((t, i) => finish(3 + i, t));
    expect(finish(7, 105)).to.deep.equal({ paceAvg: 103, paceLaps: 5 });
  });

  it(`reads the time after the line, not the stale one at it ${TestTypes.UNIT}`, () => {
    warmUp();
    frame(2, { lastLapTime: 250 });
    expect(frame(2, { lastLapTime: 100 }).paceAvg).to.equal(100);
  });

  it(`waits for the settle time ${TestTypes.UNIT}`, () => {
    warmUp();
    const at = (now += 10_000);
    frame(2, { now: at });
    expect(frame(2, { lastLapTime: 250, now: at + 4_999 }).paceLaps).to.equal(0);
    expect(frame(2, { lastLapTime: 100, now: at + 5_000 }).paceAvg).to.equal(100);
  });

  for (const [name, mark] of [
    ['pit road', { onPitRoad: true }],
    ['caution', { caution: true }],
  ] as const) {
    it(`leaves out a lap that touched ${name} ${TestTypes.UNIT}`, () => {
      warmUp();
      frame(1, mark);
      expect(finish(2, 140).paceLaps).to.equal(0);
      expect(finish(3, 100).paceAvg).to.equal(100);
    });
  }

  it(`leaves out the in-lap and the out-lap of a stop across the line ${TestTypes.UNIT}`, () => {
    warmUp();
    frame(1, { onPitRoad: true });
    expect(finish(2, 140, { onPitRoad: true }).paceLaps).to.equal(0);
    expect(finish(3, 130).paceLaps).to.equal(0);
    expect(finish(4, 100).paceAvg).to.equal(100);
  });

  it(`reads nothing for skipped laps or a lap without a time ${TestTypes.UNIT}`, () => {
    warmUp();
    expect(finish(4, 100).paceLaps).to.equal(0);
    expect(finish(5, 100).paceLaps).to.equal(0);
    expect(finish(6, -1).paceLaps).to.equal(0);
    expect(finish(7, 100).paceLaps).to.equal(1);
  });

  it(`starts over when the lap counter goes backwards ${TestTypes.UNIT}`, () => {
    warmUp();
    finish(2, 100);
    expect(frame(0)).to.deep.equal({ paceAvg: null, paceLaps: 0 });
  });
});
