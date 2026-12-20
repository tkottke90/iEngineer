import { expect } from 'chai';
import {
  assert,
  createStubInstance,
  restore,
  stub,
  useFakeTimers,
  type SinonStubbedInstance,
} from 'sinon';
import type { LiveFrame, SessionState } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { LiveProcessor } from './live-processor.js';
import { RaceState } from './race-state.js';
import { RaceEventPublisher } from './race-event-publisher.js';

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0);

// The hub's `liveFrame` builder (tests/unit/analysis/sim.ts), with every LiveFrame field.
function liveFrame(p: Partial<LiveFrame> & { ts: number }): LiveFrame {
  return {
    clientId: null,
    sessionTime: null,
    sessionNum: 0,
    sessionState: 4,
    sessionFlags: 0,
    playerCarIdx: 0,
    lap: null,
    lapCompleted: null,
    lapDistPct: null,
    onPitRoad: false,
    inPitStall: false,
    pitstopActive: false,
    isOnTrack: true,
    playerCarMyIncidentCount: null,
    playerCarTeamIncidentCount: null,
    playerCarDriverIncidentCount: null,
    pitSvFuel: null,
    speed: 50,
    gear: 4,
    rpm: 7000,
    throttle: 1,
    brake: 0,
    latAccel: 0,
    longAccel: 0,
    camCarIdx: null,
    camGroupNumber: null,
    camCameraNumber: null,
    playerCarTowTime: null,
    carIdxLapDistPct: [],
    carIdxTrackSurface: [],
    ...p,
  };
}

// iRacing reports LongAccel in m/s²: 40 m/s² ≈ 4.1 g.
const SPIKE = -40;

describe('LiveProcessor (incident detection)', () => {
  let race: RaceState;
  let events: SinonStubbedInstance<RaceEventPublisher>;

  beforeEach(() => {
    useFakeTimers({ now: NOW, toFake: ['Date'] });
    race = new RaceState();
    // Incidents are published under the open session; the no-session cases start from a fresh race state.
    race.setSession({ sessionId: '555:0' } as SessionState);
    events = createStubInstance(RaceEventPublisher);
    events.publish.resolves();
  });

  afterEach(() => {
    restore();
  });

  it(`emits hero:incident when |LongAccel| > 3 g is followed by a > 20 m/s speed drop within 0.5 s ${TestTypes.ORCHESTRATION}`, () => {
    const incidents: string[] = [];
    const proc = new LiveProcessor(race, events, null, (type) => incidents.push(type));
    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));
    expect(incidents).to.deep.equal(['hero:incident']);
  });

  it(`does not emit without a speed drop, or when the drop comes too late ${TestTypes.ORCHESTRATION}`, () => {
    const incidents: string[] = [];
    const proc = new LiveProcessor(race, events, null, (type) => incidents.push(type));
    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 48 }));
    proc.onFrame(liveFrame({ ts: 3, sessionTime: 101, longAccel: -5, speed: 20 }));
    expect(incidents).to.deep.equal([]);
  });

  it(`treats 4 m/s² (0.4 g) as normal braking ${TestTypes.ORCHESTRATION}`, () => {
    const incidents: string[] = [];
    const proc = new LiveProcessor(race, events, null, (type) => incidents.push(type));
    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: -4, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -4, speed: 25 }));
    expect(incidents).to.deep.equal([]);
  });

  // Added in the port: the published event and the edges of the detector.

  it(`should publish the incident under the current session with the spike and the drop ${TestTypes.ORCHESTRATION}`, () => {
    race.setSession({ sessionId: '555:0' } as SessionState);
    const proc = new LiveProcessor(race, events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(
      liveFrame({
        ts: 2,
        sessionTime: 100.25,
        longAccel: -5,
        speed: 28,
        lapCompleted: 7,
        lapDistPct: 0.42,
      }),
    );

    assert.calledOnceWithExactly(
      events.publish,
      {
        type: 'hero:incident',
        sessionId: '555:0',
        carIdx: null,
        sessionTime: 100.25,
        lapNumber: 7,
        lapDistPct: 0.42,
        payload: { longAccel: -5, speedDrop: 22, sessionTime: 100.25 },
      },
      '555:0',
      NOW,
    );
  });

  it(`should publish with a null lap and position when there is no lap data ${TestTypes.ORCHESTRATION}`, () => {
    race.setSession({ sessionId: '555:0' } as SessionState);
    const proc = new LiveProcessor(race, events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));

    assert.calledOnceWithExactly(
      events.publish,
      {
        type: 'hero:incident',
        sessionId: '555:0',
        carIdx: null,
        sessionTime: 100.2,
        lapNumber: null,
        lapDistPct: null,
        payload: { longAccel: -5, speedDrop: 22, sessionTime: 100.2 },
      },
      '555:0',
      NOW,
    );
  });

  it(`should not publish an incident when there is no session ${TestTypes.ORCHESTRATION}`, () => {
    const proc = new LiveProcessor(new RaceState(), events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));

    assert.notCalled(events.publish);
  });

  it(`should still report an incident to the callback when there is no session ${TestTypes.ORCHESTRATION}`, () => {
    const callback = stub();
    const proc = new LiveProcessor(new RaceState(), events, null, callback);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));

    assert.calledOnceWithExactly(callback, 'hero:incident');
  });

  it(`should swallow a failed publish ${TestTypes.ORCHESTRATION}`, async () => {
    events.publish.rejects(new Error('Connection is closed.'));
    const proc = new LiveProcessor(race, events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));
    await Promise.resolve();

    assert.calledOnce(events.publish);
  });

  it(`should report one incident per spike ${TestTypes.ORCHESTRATION}`, () => {
    const incidents: string[] = [];
    const proc = new LiveProcessor(race, events, null, (type) => incidents.push(type));

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));
    proc.onFrame(liveFrame({ ts: 3, sessionTime: 100.3, longAccel: -5, speed: 5 }));

    expect(incidents).to.deep.equal(['hero:incident']);
  });

  it(`should not count a speed drop of exactly 20 m/s ${TestTypes.ORCHESTRATION}`, () => {
    const proc = new LiveProcessor(race, events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 30 }));

    assert.notCalled(events.publish);
  });

  it(`should still count a drop that arrives exactly 0.5 s after the spike ${TestTypes.ORCHESTRATION}`, () => {
    const proc = new LiveProcessor(race, events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.5, longAccel: -5, speed: 28 }));

    assert.calledOnce(events.publish);
  });

  it(`should detect a positive (rear impact) acceleration spike too ${TestTypes.ORCHESTRATION}`, () => {
    const proc = new LiveProcessor(race, events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: 40, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: 0, speed: 28 }));

    assert.calledOnce(events.publish);
  });

  it(`should ignore frames missing acceleration, speed or session time ${TestTypes.ORCHESTRATION}`, () => {
    const proc = new LiveProcessor(race, events);

    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: null, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: null, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 3, sessionTime: 100.2, longAccel: -5, speed: 28 }));

    assert.notCalled(events.publish);
  });

  it(`should forget a pending spike when reset ${TestTypes.ORCHESTRATION}`, () => {
    const proc = new LiveProcessor(race, events);
    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));

    proc.reset();
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));

    assert.notCalled(events.publish);
  });

  describe('tows', () => {
    const tow = (ts: number, towS: number | null) =>
      liveFrame({ ts, sessionTime: 200 + ts, playerCarTowTime: towS, lapCompleted: 12 });

    it(`should publish a tow's start and end from the game's tow time ${TestTypes.ORCHESTRATION}`, () => {
      race.setSession({ sessionId: '555:0' } as SessionState);
      const proc = new LiveProcessor(race, events, 4);
      proc.onFrame(tow(1, 0));
      proc.onFrame(tow(2, 95));
      proc.onFrame(tow(3, 94));
      proc.onFrame(tow(4, 0));
      const published = events.publish.args.map(([e]) => [e.type, e.carIdx, e.payload]);
      expect(published).to.deep.equal([
        ['hero:tow', 4, { carIdx: 4, towS: 95, phase: 'start' }],
        ['hero:tow', 4, { carIdx: 4, towS: 94, phase: 'end' }],
      ]);
    });

    it(`should not publish without a tow, and start again after a new session ${TestTypes.ORCHESTRATION}`, () => {
      race.setSession({ sessionId: '555:0' } as SessionState);
      const proc = new LiveProcessor(race, events, 4);
      proc.onFrame(tow(1, null));
      proc.onFrame(tow(2, 0));
      assert.notCalled(events.publish);
      proc.onFrame(tow(3, 30));
      proc.reset();
      proc.onFrame(tow(4, 29));
      expect(events.publish.args.map(([e]) => e.payload.phase)).to.deep.equal(['start', 'start']);
    });
  });
});
