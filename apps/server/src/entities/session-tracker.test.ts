import { expect } from 'chai';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { SessionTracker, sessionBaseOf } from './session-tracker.js';

// Ported from apps/hub-server/tests/unit/session/session-tracker.test.ts.
function active(o: Partial<SessionEvent> = {}): SessionEvent {
  return {
    active: true,
    ts: 1000,
    client_id: 'rig-1',
    track_name: 'T',
    player_car_name: 'C',
    player_car_idx: 1,
    session_type: 'Race',
    wall_clock_time: '',
    ...o,
  };
}

describe('SessionTracker', () => {
  describe('#onSessionEvent', () => {
    it(`should start a session keyed by sub-session id and SessionNum 0 when the first active event has a sub-session id ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();

      expect(t.onSessionEvent(active({ sub_session_id: 77, session_id: 5 }))).to.deep.equal({
        ended: null,
        started: '77:0',
      });
    });

    it(`should keep the key when a repeated session-info update has the same sub-session id ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ sub_session_id: 77, session_id: 5 }));

      expect(
        t.onSessionEvent(active({ sub_session_id: 77, session_id: 5, ts: 2000 })),
      ).to.deep.equal({
        ended: null,
        started: null,
      });
      expect(t.currentKey).to.equal('77:0');
    });

    it(`should key by s<session id> when the sub-session id is 0 ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();

      expect(t.onSessionEvent(active({ session_id: 5, sub_session_id: 0 })).started).to.equal(
        's5:0',
      );
    });

    it(`should key by local-<ts> when the event has neither id ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();

      expect(t.onSessionEvent(active({ ts: 1000 })).started).to.equal('local-1000:0');
    });

    it(`should keep the local key when later updates of a local session carry a new ts ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ ts: 1000 }));

      expect(t.onSessionEvent(active({ ts: 5000 })).started).to.equal(null);
      expect(t.currentKey).to.equal('local-1000:0');
    });

    it(`should end the session when the event is inactive ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ ts: 1000 }));

      expect(t.onSessionEvent({ active: false, ts: 2000, client_id: 'rig-1' })).to.deep.equal({
        ended: 'local-1000:0',
        started: null,
      });
    });

    it(`should give a new local session a new key when it starts after the previous one ended ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ ts: 1000 }));
      t.onSessionEvent({ active: false, ts: 2000, client_id: 'rig-1' });

      expect(t.onSessionEvent(active({ ts: 3000 })).started).to.equal('local-3000:0');
    });

    it(`should end the old session and start a new one when the sub-session id changes ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ sub_session_id: 1 }));

      expect(t.onSessionEvent(active({ sub_session_id: 2 }))).to.deep.equal({
        ended: '1:0',
        started: '2:0',
      });
    });
  });

  describe('#onSessionNum', () => {
    it(`should report no transition when SessionNum is unchanged ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ sub_session_id: 77 }));

      expect(t.onSessionNum(0)).to.deep.equal({ ended: null, started: null });
    });

    it(`should roll the key when SessionNum changes (practice to race) ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ sub_session_id: 77 }));
      t.onSessionNum(0);

      expect(t.onSessionNum(2)).to.deep.equal({ ended: '77:0', started: '77:2' });
    });

    it(`should report no transition when SessionNum is null ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ sub_session_id: 77 }));

      expect(t.onSessionNum(null)).to.deep.equal({ ended: null, started: null });
      expect(t.currentKey).to.equal('77:0');
    });

    it(`should report no transition but remember SessionNum when it changes before any session ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();

      expect(t.onSessionNum(3)).to.deep.equal({ ended: null, started: null });
      expect(t.onSessionEvent(active({ sub_session_id: 77 })).started).to.equal('77:3');
    });
  });

  describe('#onDisconnect', () => {
    it(`should report no transition when there is no session ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ ts: 1000 }));
      t.onSessionEvent({ active: false, ts: 2000, client_id: 'rig-1' });

      expect(t.onDisconnect()).to.deep.equal({ ended: null, started: null });
    });

    it(`should end the current session ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ ts: 3000 }));

      expect(t.onDisconnect().ended).to.equal('local-3000:0');
    });
  });

  describe('#restore', () => {
    it(`should resume the restored key and identity ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();

      t.restore({ base: '77', sessionNum: 2, key: '77:2' });

      expect(t.currentKey).to.equal('77:2');
      expect(t.identity()).to.deep.equal({ base: '77', sessionNum: 2, key: '77:2' });
    });

    it(`should open no new session when the replayed session event and SessionNum match the restored session ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.restore({ base: '77', sessionNum: 2, key: '77:2' });

      expect(t.onSessionEvent(active({ sub_session_id: 77 }))).to.deep.equal({
        ended: null,
        started: null,
      });
      expect(t.onSessionNum(2)).to.deep.equal({ ended: null, started: null });
    });

    it(`should end the restored session and keep its SessionNum when a different sub-session arrives ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.restore({ base: '77', sessionNum: 2, key: '77:2' });

      expect(t.onSessionEvent(active({ sub_session_id: 78 }))).to.deep.equal({
        ended: '77:2',
        started: '78:2',
      });
    });
  });

  describe('#identity', () => {
    it(`should be null before any session ${TestTypes.UNIT}`, () => {
      expect(new SessionTracker().identity()).to.equal(null);
    });

    it(`should be null after the session ended ${TestTypes.UNIT}`, () => {
      const t = new SessionTracker();
      t.onSessionEvent(active({ sub_session_id: 1 }));

      t.onDisconnect();

      expect(t.identity()).to.equal(null);
    });
  });
});

describe('sessionBaseOf', () => {
  const event = (over: Record<string, unknown> = {}) =>
    ({
      active: true,
      ts: 5,
      client_id: 'rig-1',
      sub_session_id: 0,
      session_id: 0,
      ...over,
    }) as never;

  it(`should be the sub-session id for an official session ${TestTypes.UNIT}`, () => {
    expect(sessionBaseOf(event({ sub_session_id: 601 }), 'rig-1')).to.equal('601');
  });

  it(`should fall back to s and the session id ${TestTypes.UNIT}`, () => {
    expect(sessionBaseOf(event({ session_id: 77 }), 'rig-1')).to.equal('s77');
  });

  it(`should give an offline session the client's own base ${TestTypes.UNIT}`, () => {
    expect(sessionBaseOf(event(), 'rig-1')).to.equal('local-rig-1-5');
  });

  it(`should keep the client's offline base while it stays in that session ${TestTypes.UNIT}`, () => {
    expect(sessionBaseOf(event({ ts: 9 }), 'rig-1', 'local-rig-1-5')).to.equal('local-rig-1-5');
  });

  it(`should not take another client's offline base ${TestTypes.UNIT}`, () => {
    expect(sessionBaseOf(event(), 'rig-2', 'local-rig-1-5')).to.equal('local-rig-2-5');
  });
});

describe('SessionTracker with a fixed base', () => {
  it(`should key the session by the context's base, whatever the event says ${TestTypes.UNIT}`, () => {
    const tracker = new SessionTracker('local-rig-1-5');

    expect(
      tracker.onSessionEvent({ active: true, ts: 99, client_id: 'rig-1' } as never),
    ).to.deep.equal({
      ended: null,
      started: 'local-rig-1-5:0',
    });
  });
});
