import { expect } from 'chai';
import {
  assert,
  createStubInstance,
  restore,
  stub,
  useFakeTimers,
  type SinonStubbedInstance,
} from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { SessionEventProcessor } from './session-event-processor.js';
import type { DriverInfo } from './session-processor.js';
import { RaceState } from './race-state.js';
import { RaceEventPublisher } from './race-event-publisher.js';

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0);

function activeEvent(overrides: Partial<SessionEvent> = {}): SessionEvent {
  return {
    active: true,
    ts: 1719619200000,
    client_id: 'rig-1',
    track_name: 'Watkins Glen Boot',
    player_car_name: 'BMW M4 GT3',
    player_car_idx: 3,
    session_type: 'Race',
    wall_clock_time: '14:00:00',
    sub_session_id: 555,
    drivers: [
      {
        car_idx: 0,
        user_name: 'Pace Car',
        car_number: '0',
        team_name: '',
        car_class_id: 11,
        car_class_short_name: '',
        car_screen_name: '',
        is_spectator: false,
        is_pace_car: true,
      },
      {
        car_idx: 3,
        user_name: 'Jane',
        car_number: '007',
        team_name: 'Team J',
        car_class_id: 4029,
        car_class_short_name: 'GT3',
        car_screen_name: 'BMW',
        is_spectator: false,
        is_pace_car: false,
      },
    ],
    ...overrides,
  };
}

describe('SessionEventProcessor', () => {
  let race: RaceState;
  let events: SinonStubbedInstance<RaceEventPublisher>;
  let seeded: DriverInfo[][];
  let proc: SessionEventProcessor;

  beforeEach(() => {
    useFakeTimers({ now: NOW, toFake: ['Date'] });
    race = new RaceState();
    events = createStubInstance(RaceEventPublisher);
    events.publish.resolves();
    seeded = [];
    const logger = { warn: stub(), info: stub(), debug: stub(), error: stub() };
    proc = new SessionEventProcessor(race, events, logger as unknown as NamespacedLogger, (d) =>
      seeded.push(d),
    );
  });

  afterEach(() => {
    restore();
  });

  it(`sets the session under the tracker key and seeds the field without the pace car ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');
    const s = race.getSnapshot().session;
    expect(s.sessionId).to.equal('555:0');
    expect(s.trackName).to.equal('Watkins Glen Boot');
    expect(s.playerCarIdx).to.equal(3);
    expect(seeded).to.have.length(1);
    expect(seeded[0].map((d) => d.carNumber)).to.deep.equal(['007']);
  });

  it(`keeps session phase and start time across repeated events of the same session ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');
    race.setSession({ ...race.getSnapshot().session, sessionPhase: 'Racing' });
    await proc.apply(activeEvent({ ts: 1719619300000 }), '555:0');
    const s = race.getSnapshot().session;
    expect(s.sessionPhase).to.equal('Racing');
    expect(s.sessionStartWallClock).to.equal(1719619200000);
  });

  it(`marks PostRace, clears the hero and emits phase_change when the session ends ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');
    await proc.apply({ active: false, ts: 1719619999999, client_id: 'rig-1' }, null);
    const s = race.getSnapshot().session;
    expect(s.sessionPhase).to.equal('PostRace');
    expect(s.playerCarIdx).to.equal(null);
    assert.calledOnceWithExactly(
      events.publish,
      {
        type: 'session:phase_change',
        sessionId: '555:0',
        sessionTime: null,
        lapNumber: null,
        lapDistPct: null,
        payload: { from: 'PreSession', to: 'PostRace' },
      },
      '555:0',
      NOW,
    );
  });

  it(`accepts a v0 event without the v1 fields ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(
      {
        active: true,
        ts: 1,
        client_id: 'rig-1',
        track_name: 'Okayama',
        player_car_name: 'MX-5',
        player_car_idx: 1,
        session_type: 'Practice',
        wall_clock_time: '',
      },
      'local-1:0',
    );
    expect(race.getSnapshot().session.trackName).to.equal('Okayama');
    expect(seeded).to.have.length(0);
  });

  // Added in the port.

  it(`should build a fresh PreSession state with the hub's defaults when a session starts ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');

    expect(race.getSnapshot().session).to.deep.equal({
      sessionId: '555:0',
      trackName: 'Watkins Glen Boot',
      trackLengthMeters: 0,
      sessionType: 'Race',
      sessionPhase: 'PreSession',
      lapsTotal: null,
      lapsRemaining: null,
      timeRemaining: null,
      flags: 0,
      weather: { tempCelsius: 0, humidity: 0, windSpeedMs: 0, skies: 'Clear' },
      sessionStartWallClock: 1719619200000,
      playerCarIdx: 3,
    });
  });

  it(`should start over in PreSession when the session key changes ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');
    race.setSession({ ...race.getSnapshot().session, sessionPhase: 'Racing', flags: 4 });

    await proc.apply(activeEvent({ ts: 1719620000000 }), '555:1');

    expect(race.getSnapshot().session).to.deep.include({
      sessionId: '555:1',
      sessionPhase: 'PreSession',
      flags: 0,
      sessionStartWallClock: 1719620000000,
    });
  });

  it(`should fill a missing track and session type with Unknown on a new session ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply({ active: true, ts: 1, client_id: 'rig-1' }, '555:0');

    expect(race.getSnapshot().session).to.deep.include({
      trackName: 'Unknown',
      sessionType: 'Unknown',
      playerCarIdx: null,
    });
  });

  it(`should keep the known track and session type when a repeat event of the session omits them ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');

    await proc.apply({ active: true, ts: 2, client_id: 'rig-1', player_car_idx: 3 }, '555:0');

    expect(race.getSnapshot().session).to.deep.include({
      trackName: 'Watkins Glen Boot',
      sessionType: 'Race',
    });
  });

  it(`should take the new player carIdx when it changes during the session ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');

    await proc.apply(activeEvent({ player_car_idx: 7 }), '555:0');

    expect(race.getSnapshot().session.playerCarIdx).to.equal(7);
  });

  it(`should map drivers to DriverInfo and leave out spectators ${TestTypes.ORCHESTRATION}`, async () => {
    const [, jane] = activeEvent().drivers!;

    await proc.apply(
      activeEvent({
        drivers: [jane, { ...jane, car_idx: 9, user_name: 'Watcher', is_spectator: true }],
      }),
      '555:0',
    );

    expect(seeded).to.deep.equal([
      [{ carIdx: 3, userName: 'Jane', carNumber: '007', teamName: 'Team J', carClassID: 4029 }],
    ]);
  });

  it(`should not publish anything when a session starts ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');

    assert.notCalled(events.publish);
  });

  it(`should ignore an end event when no session has started ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply({ active: false, ts: 1, client_id: 'rig-1' }, null);

    expect(race.getSnapshot().session).to.equal(null);
    assert.notCalled(events.publish);
  });

  it(`should treat an active event without a session key as the session ending ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');

    await proc.apply(activeEvent(), null);

    expect(race.getSnapshot().session.sessionPhase).to.equal('PostRace');
    assert.calledOnce(events.publish);
  });

  it(`should reject when publishing the phase change fails ${TestTypes.ORCHESTRATION}`, async () => {
    await proc.apply(activeEvent(), '555:0');
    events.publish.rejects(new Error('Connection is closed.'));

    const err = await proc
      .apply({ active: false, ts: 2, client_id: 'rig-1' }, null)
      .catch((e: Error) => e);

    expect(err).to.be.instanceOf(Error).with.property('message', 'Connection is closed.');
  });

  it(`should not seed the field when no seed callback was given ${TestTypes.ORCHESTRATION}`, async () => {
    const logger = { warn: stub(), info: stub(), debug: stub(), error: stub() };
    const unseeded = new SessionEventProcessor(race, events, logger as unknown as NamespacedLogger);

    await unseeded.apply(activeEvent(), '555:0');

    expect(race.getSnapshot().field).to.deep.equal({});
  });
});
