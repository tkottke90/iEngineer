import { describe, it } from 'mocha';
import { expect } from 'chai';
import { SessionTracker } from '../../../src/session/session-tracker.js';

const active = (o: Record<string, unknown> = {}) =>
  ({
    active: true,
    ts: 1000,
    track_name: 'T',
    player_car_name: 'C',
    player_car_idx: 1,
    session_type: 'Race',
    wall_clock_time: '',
    ...o,
  }) as never;

describe('SessionTracker', () => {
  it('keys by sub-session id and ignores repeated session-info updates', () => {
    const t = new SessionTracker();
    expect(t.onSessionEvent(active({ sub_session_id: 77, session_id: 5 }))).to.deep.equal({
      ended: null,
      started: '77:0',
    });
    expect(t.onSessionEvent(active({ sub_session_id: 77, session_id: 5, ts: 2000 }))).to.deep.equal(
      { ended: null, started: null },
    );
    expect(t.currentKey).to.equal('77:0');
  });

  it('falls back to session id, then a stable local key', () => {
    const a = new SessionTracker();
    expect(a.onSessionEvent(active({ session_id: 5, sub_session_id: 0 })).started).to.equal('s5:0');
    const b = new SessionTracker();
    expect(b.onSessionEvent(active({ ts: 1000 })).started).to.equal('local-1000:0');
    expect(b.onSessionEvent(active({ ts: 5000 })).started).to.equal(null);
    expect(b.currentKey).to.equal('local-1000:0');
  });

  it('rolls the key when SessionNum changes (practice → race)', () => {
    const t = new SessionTracker();
    t.onSessionEvent(active({ sub_session_id: 77 }));
    expect(t.onSessionNum(0)).to.deep.equal({ ended: null, started: null });
    expect(t.onSessionNum(2)).to.deep.equal({ ended: '77:0', started: '77:2' });
  });

  it('ends on inactive event or disconnect, and a new local session gets a new key', () => {
    const t = new SessionTracker();
    t.onSessionEvent(active({ ts: 1000 }));
    expect(t.onSessionEvent({ active: false, ts: 2000 })).to.deep.equal({
      ended: 'local-1000:0',
      started: null,
    });
    expect(t.onDisconnect()).to.deep.equal({ ended: null, started: null });
    expect(t.onSessionEvent(active({ ts: 3000 })).started).to.equal('local-3000:0');
    expect(t.onDisconnect().ended).to.equal('local-3000:0');
  });

  it('a different sub-session ends the old session and starts a new one', () => {
    const t = new SessionTracker();
    t.onSessionEvent(active({ sub_session_id: 1 }));
    expect(t.onSessionEvent(active({ sub_session_id: 2 }))).to.deep.equal({
      ended: '1:0',
      started: '2:0',
    });
  });

  it('resumes a restored session without opening a new one', () => {
    const t = new SessionTracker();
    t.restore({ base: '77', sessionNum: 2, key: '77:2' });
    expect(t.currentKey).to.equal('77:2');
    expect(t.identity()).to.deep.equal({ base: '77', sessionNum: 2, key: '77:2' });
    // The replayed session event and live SessionNum are the same session.
    expect(t.onSessionEvent(active({ sub_session_id: 77 }))).to.deep.equal({
      ended: null,
      started: null,
    });
    expect(t.onSessionNum(2)).to.deep.equal({ ended: null, started: null });
    expect(t.onSessionEvent(active({ sub_session_id: 78 }))).to.deep.equal({
      ended: '77:2',
      started: '78:2',
    });
  });

  it('has no identity between sessions', () => {
    const t = new SessionTracker();
    expect(t.identity()).to.equal(null);
    t.onSessionEvent(active({ sub_session_id: 1 }));
    t.onDisconnect();
    expect(t.identity()).to.equal(null);
  });
});
