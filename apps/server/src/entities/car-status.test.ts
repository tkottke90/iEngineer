import { expect } from 'chai';
import type { CarStatus, SessionPhase } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CarStatusTracker, isTrouble, type CarStatusInput } from './car-status.js';

// A 4 km track and a 100 s lap: normal speed is 40 m/s, 1% of a lap per second.
const TRACK_M = 4_000;
const STEP_MS = 250;
const T0 = 1_000_000;

const CAR: CarStatusInput = {
  lapDistPct: 0.2,
  trackSurface: 3,
  onPitRoad: false,
  lastLapTime: 100,
  bestLapTime: 99,
  estimatedLapTime: 101,
};

interface Drive {
  /** Seconds to drive. */
  seconds: number;
  /** Laps per second. */
  rate: number;
  from?: number;
  phase?: SessionPhase;
  sessionType?: string;
  car?: Partial<CarStatusInput>;
  trackLengthMeters?: number;
}

/** Feeds one car's frames every 250 ms and returns the last status. */
function drive(
  tracker: CarStatusTracker,
  start: number,
  d: Drive,
): { status: CarStatus; end: number; pct: number } {
  let pct = d.from ?? 0.2;
  let status: CarStatus = 'racing';
  let ts = start;
  const steps = Math.round((d.seconds * 1000) / STEP_MS);
  for (let i = 0; i <= steps; i++) {
    ts = start + i * STEP_MS;
    status = tracker.update(
      0,
      { ...CAR, ...d.car, lapDistPct: pct },
      {
        trackLengthMeters: d.trackLengthMeters ?? TRACK_M,
        phase: d.phase ?? 'Racing',
        sessionType: d.sessionType ?? 'Race',
      },
      ts,
    );
    pct = (pct + d.rate * (STEP_MS / 1000)) % 1;
  }
  return { status, end: ts, pct };
}

function once(
  tracker: CarStatusTracker,
  ts: number,
  car: Partial<CarStatusInput>,
  phase: SessionPhase = 'Racing',
) {
  return tracker.update(
    0,
    { ...CAR, ...car },
    { trackLengthMeters: TRACK_M, phase, sessionType: 'Race' },
    ts,
  );
}

describe('CarStatusTracker', () => {
  let tracker: CarStatusTracker;

  beforeEach(() => {
    tracker = new CarStatusTracker();
  });

  describe('racing', () => {
    it(`should be racing when the car moves at normal speed ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0.01 }).status).to.equal('racing');
    });

    it(`should stay racing across start/finish ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0.01, from: 0.985 }).status).to.equal('racing');
    });

    it(`should be racing when the track length is unknown ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0, trackLengthMeters: 0 }).status).to.equal(
        'racing',
      );
    });
  });

  describe('stopped', () => {
    it(`should be stopped after a full 3 s window with no progress while racing ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 3, rate: 0 }).status).to.equal('stopped');
    });

    it(`should not be stopped before the window is full ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 2.75, rate: 0 }).status).to.equal('racing');
    });

    it(`should be stopped under caution ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 3, rate: 0, phase: 'Caution' }).status).to.equal(
        'stopped',
      );
    });

    it(`should not be stopped on the grid before the start ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0, phase: 'PreSession' }).status).to.equal(
        'racing',
      );
    });

    it(`should be stopped when crawling under 5 m in 3 s ${TestTypes.UNIT}`, () => {
      // 0.00025 laps/s on 4 km is 1 m/s: 3 m in the window
      expect(drive(tracker, T0, { seconds: 3, rate: 0.00025 }).status).to.equal('stopped');
    });

    it(`should start a new window after a jump back (a reset to the pits) ${TestTypes.UNIT}`, () => {
      const first = drive(tracker, T0, { seconds: 4, rate: 0.01, from: 0.6 });
      const afterJump = drive(tracker, first.end + STEP_MS, { seconds: 2, rate: 0, from: 0.1 });
      expect(afterJump.status).to.equal('racing');
    });
  });

  describe('outside a race', () => {
    const sessionType = 'Practice';

    it(`should not call a slow lap slow ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0.003, sessionType }).status).to.equal(
        'racing',
      );
    });

    it(`should still call a stopped car stopped ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 3, rate: 0, sessionType }).status).to.equal('stopped');
    });

    it(`should not call a car that leaves the world from the track a tow ${TestTypes.UNIT}`, () => {
      const { end } = drive(tracker, T0, { seconds: 1, rate: 0.01, sessionType });

      const status = tracker.update(
        0,
        { ...CAR, trackSurface: -1 },
        { trackLengthMeters: TRACK_M, phase: 'Racing', sessionType },
        end + STEP_MS,
      );

      expect(status).to.equal('out');
    });
  });

  describe('slow', () => {
    it(`should be slow below half its normal speed while racing ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0.003 }).status).to.equal('slow');
    });

    it(`should not be slow at just over half speed ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0.0055 }).status).to.equal('racing');
    });

    it(`should not be slow under caution ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0.003, phase: 'Caution' }).status).to.equal(
        'racing',
      );
    });

    it(`should measure against the best lap when there is no last lap ${TestTypes.UNIT}`, () => {
      // Best lap 50 s: normal is 2% a lap per second, so 0.9% is slow
      const car = { lastLapTime: 0, bestLapTime: 50 };
      expect(drive(tracker, T0, { seconds: 4, rate: 0.009, car }).status).to.equal('slow');
    });

    it(`should measure against the estimated lap when there is no last or best lap ${TestTypes.UNIT}`, () => {
      const car = { lastLapTime: 0, bestLapTime: 0, estimatedLapTime: 50 };
      expect(drive(tracker, T0, { seconds: 4, rate: 0.009, car }).status).to.equal('slow');
    });

    it(`should never be slow without any lap time ${TestTypes.UNIT}`, () => {
      const car = { lastLapTime: 0, bestLapTime: 0, estimatedLapTime: 0 };
      expect(drive(tracker, T0, { seconds: 4, rate: 0.001, car }).status).to.equal('racing');
    });

    it(`should not be slow in the 10 s after leaving pit road ${TestTypes.UNIT}`, () => {
      once(tracker, T0, { onPitRoad: true });
      expect(drive(tracker, T0 + STEP_MS, { seconds: 4, rate: 0.003 }).status).to.equal('racing');
    });

    it(`should be slow again once the pit exit grace has passed ${TestTypes.UNIT}`, () => {
      once(tracker, T0, { onPitRoad: true });
      expect(drive(tracker, T0 + STEP_MS, { seconds: 11, rate: 0.003 }).status).to.equal('slow');
    });
  });

  describe('off_track', () => {
    it(`should be off_track when iRacing reports the car off the track ${TestTypes.UNIT}`, () => {
      expect(once(tracker, T0, { trackSurface: 0 })).to.equal('off_track');
    });

    it(`should be off_track rather than stopped when stationary off the track ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0, car: { trackSurface: 0 } }).status).to.equal(
        'off_track',
      );
    });
  });

  describe('pit', () => {
    it(`should be pit on pit road ${TestTypes.UNIT}`, () => {
      expect(once(tracker, T0, { onPitRoad: true })).to.equal('pit');
    });

    it(`should be pit rather than stopped when stationary in the pit box ${TestTypes.UNIT}`, () => {
      expect(drive(tracker, T0, { seconds: 4, rate: 0, car: { onPitRoad: true } }).status).to.equal(
        'pit',
      );
    });
  });

  describe('towing and out', () => {
    it(`should be towing when a racing car leaves the world from the track ${TestTypes.UNIT}`, () => {
      const raced = drive(tracker, T0, { seconds: 1, rate: 0.01 });
      expect(once(tracker, raced.end + STEP_MS, { trackSurface: -1 })).to.equal('towing');
    });

    it(`should stay towing while the car is out of the world ${TestTypes.UNIT}`, () => {
      const raced = drive(tracker, T0, { seconds: 1, rate: 0.01 });
      once(tracker, raced.end + STEP_MS, { trackSurface: -1 });
      expect(once(tracker, raced.end + 10_000, { trackSurface: -1 })).to.equal('towing');
    });

    it(`should be racing again when the towed car reappears ${TestTypes.UNIT}`, () => {
      const raced = drive(tracker, T0, { seconds: 1, rate: 0.01 });
      once(tracker, raced.end + STEP_MS, { trackSurface: -1 });
      expect(once(tracker, raced.end + 10_000, {})).to.equal('racing');
    });

    it(`should be out when the car was never in the world ${TestTypes.UNIT}`, () => {
      expect(once(tracker, T0, { trackSurface: -1 })).to.equal('out');
    });

    it(`should be out when the car leaves the world from pit road ${TestTypes.UNIT}`, () => {
      once(tracker, T0, { onPitRoad: true });
      expect(once(tracker, T0 + STEP_MS, { trackSurface: -1 })).to.equal('out');
    });

    it(`should be out when a car leaves the world from the track after the race ${TestTypes.UNIT}`, () => {
      const raced = drive(tracker, T0, { seconds: 1, rate: 0.01, phase: 'PostRace' });
      expect(once(tracker, raced.end + STEP_MS, { trackSurface: -1 }, 'PostRace')).to.equal('out');
    });
  });

  describe('towed into the stall', () => {
    // A tow puts the car in its stall from the track: no pit approach (surface 2), no pit road first.
    const STALL = { trackSurface: 1, onPitRoad: true };
    const racing = (phase: SessionPhase = 'Racing') =>
      drive(tracker, T0, { seconds: 1, rate: 0.01, phase });

    it(`should be towing when a racing car turns up in its stall from the track ${TestTypes.UNIT}`, () => {
      const raced = racing();
      expect(once(tracker, raced.end + STEP_MS, STALL)).to.equal('towing');
    });

    it(`should be towing before the pit-road flag catches up with the stall ${TestTypes.UNIT}`, () => {
      const raced = racing();
      expect(once(tracker, raced.end + STEP_MS, { trackSurface: 1, onPitRoad: false })).to.equal(
        'towing',
      );
    });

    it(`should be towing under a caution ${TestTypes.UNIT}`, () => {
      const raced = racing('Caution');
      expect(once(tracker, raced.end + STEP_MS, STALL, 'Caution')).to.equal('towing');
    });

    it(`should stay towing while the car sits in the stall, however long ${TestTypes.UNIT}`, () => {
      const raced = racing();
      once(tracker, raced.end + STEP_MS, STALL);
      expect(once(tracker, raced.end + 600_000, STALL)).to.equal('towing');
    });

    it(`should stay towing across the stall after leaving the world on the way ${TestTypes.UNIT}`, () => {
      const raced = racing();
      expect(once(tracker, raced.end + STEP_MS, { trackSurface: -1 })).to.equal('towing');
      expect(once(tracker, raced.end + 2 * STEP_MS, STALL)).to.equal('towing');
      expect(once(tracker, raced.end + 60_000, STALL)).to.equal('towing');
    });

    it(`should be pit once the car leaves the stall along pit road ${TestTypes.UNIT}`, () => {
      const raced = racing();
      once(tracker, raced.end + STEP_MS, STALL);
      expect(once(tracker, raced.end + 60_000, { trackSurface: 2, onPitRoad: true })).to.equal(
        'pit',
      );
    });

    it(`should be racing when a tow is released straight onto the track ${TestTypes.UNIT}`, () => {
      const raced = racing();
      once(tracker, raced.end + STEP_MS, STALL);
      expect(once(tracker, raced.end + 35_000, { trackSurface: 3 })).to.equal('racing');
    });

    it(`should be out, not towing, when the car leaves the stall for the lobby ${TestTypes.UNIT}`, () => {
      const raced = racing();
      once(tracker, raced.end + STEP_MS, STALL);
      expect(once(tracker, raced.end + 60_000, { trackSurface: -1 })).to.equal('out');
    });

    it(`should not call a normal stop a tow: the car passes the approach and pit road first ${TestTypes.UNIT}`, () => {
      const raced = racing();
      expect(once(tracker, raced.end + STEP_MS, { trackSurface: 2, onPitRoad: true })).to.equal(
        'pit',
      );
      expect(once(tracker, raced.end + 2 * STEP_MS, STALL)).to.equal('pit');
      expect(once(tracker, raced.end + 30_000, STALL)).to.equal('pit');
    });

    it(`should not call a car in its stall a tow when it was never in the world ${TestTypes.UNIT}`, () => {
      expect(once(tracker, T0, STALL)).to.equal('pit');
    });

    it(`should not call a car in its stall a tow when it was last on pit road ${TestTypes.UNIT}`, () => {
      once(tracker, T0, { trackSurface: 3, onPitRoad: true });
      expect(once(tracker, T0 + STEP_MS, STALL)).to.equal('pit');
    });

    it(`should not call it a tow outside Racing and Caution ${TestTypes.UNIT}`, () => {
      const raced = racing('PostRace');
      expect(once(tracker, raced.end + STEP_MS, STALL, 'PostRace')).to.equal('pit');
    });

    it(`should not call it a tow after a gap in the frames: the car may have driven in ${TestTypes.UNIT}`, () => {
      const raced = racing();
      expect(once(tracker, raced.end + 3_000, STALL)).to.equal('pit');
    });

    it(`should forget the tow on a reset ${TestTypes.UNIT}`, () => {
      const raced = racing();
      once(tracker, raced.end + STEP_MS, STALL);
      tracker.reset();
      expect(once(tracker, raced.end + 2 * STEP_MS, STALL)).to.equal('pit');
    });
  });

  describe('#reset', () => {
    it(`should forget that a car was towing ${TestTypes.UNIT}`, () => {
      const raced = drive(tracker, T0, { seconds: 1, rate: 0.01 });
      once(tracker, raced.end + STEP_MS, { trackSurface: -1 });

      tracker.reset();

      expect(once(tracker, raced.end + 2 * STEP_MS, { trackSurface: -1 })).to.equal('out');
    });

    it(`should forget the progress window ${TestTypes.UNIT}`, () => {
      const stopped = drive(tracker, T0, { seconds: 3, rate: 0 });

      tracker.reset();

      expect(once(tracker, stopped.end + STEP_MS, {})).to.equal('racing');
    });
  });
});

describe('isTrouble', () => {
  const cases: Array<[CarStatus, boolean]> = [
    ['off_track', true],
    ['stopped', true],
    ['slow', true],
    ['towing', true],
    ['racing', false],
    ['pit', false],
    ['out', false],
  ];

  cases.forEach(([status, trouble]) => {
    it(`should call ${status} ${trouble ? 'trouble' : 'not trouble'} ${TestTypes.UNIT}`, () => {
      expect(isTrouble(status)).to.equal(trouble);
    });
  });
});
