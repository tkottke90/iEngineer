import { describe, it, beforeEach } from 'mocha';
import { expect } from 'chai';
import type { SessionEvent } from '@iracing-engineer/types';
import { SessionEventProcessor } from '../../../src/pipeline/session-event-processor.js';
import type { DriverInfo } from '../../../src/pipeline/session-processor.js';
import * as raceState from '../../../src/state/race-state.js';

function mockRedis(publishedEvents: unknown[]) {
  return {
    setex: async () => {},
    publish: async (_ch: string, msg: string) => {
      publishedEvents.push(JSON.parse(msg));
      return 0;
    },
    lpush: async () => 1,
    ltrim: async () => {},
    expire: async () => {},
  } as any;
}

function activeEvent(overrides: Partial<SessionEvent> = {}): SessionEvent {
  return {
    active: true,
    ts: 1719619200000,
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
  let published: any[];
  let seeded: DriverInfo[][];
  let proc: SessionEventProcessor;

  beforeEach(() => {
    published = [];
    seeded = [];
    raceState.resetRaceState();
    proc = new SessionEventProcessor(mockRedis(published), (d) => seeded.push(d));
  });

  it('sets the session under the tracker key and seeds the field without the pace car', async () => {
    await proc.apply(activeEvent(), '555:0');
    const s = raceState.getSnapshot().session;
    expect(s.sessionId).to.equal('555:0');
    expect(s.trackName).to.equal('Watkins Glen Boot');
    expect(s.playerCarIdx).to.equal(3);
    expect(seeded).to.have.length(1);
    expect(seeded[0].map((d) => d.carNumber)).to.deep.equal(['007']);
  });

  it('keeps session phase and start time across repeated events of the same session', async () => {
    await proc.apply(activeEvent(), '555:0');
    raceState.setSession({ ...raceState.getSnapshot().session, sessionPhase: 'Racing' });
    await proc.apply(activeEvent({ ts: 1719619300000 }), '555:0');
    const s = raceState.getSnapshot().session;
    expect(s.sessionPhase).to.equal('Racing');
    expect(s.sessionStartWallClock).to.equal(1719619200000);
  });

  it('marks PostRace, clears the hero and emits phase_change when the session ends', async () => {
    await proc.apply(activeEvent(), '555:0');
    await proc.apply({ active: false, ts: 1719619999999 }, null);
    const s = raceState.getSnapshot().session;
    expect(s.sessionPhase).to.equal('PostRace');
    expect(s.playerCarIdx).to.equal(null);
    const change = published.find((e) => e.type === 'session:phase_change');
    expect(change.payload).to.deep.equal({ from: 'PreSession', to: 'PostRace' });
  });

  it('accepts a v0 event without the v1 fields', async () => {
    await proc.apply(
      {
        active: true,
        ts: 1,
        track_name: 'Okayama',
        player_car_name: 'MX-5',
        player_car_idx: 1,
        session_type: 'Practice',
        wall_clock_time: '',
      },
      'local-1:0',
    );
    expect(raceState.getSnapshot().session.trackName).to.equal('Okayama');
    expect(seeded).to.have.length(0);
  });
});
