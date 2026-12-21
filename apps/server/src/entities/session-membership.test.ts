import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { fakeRedis } from '../../test/helpers/fake-redis.js';
import type { OccupancyRecord } from '../types/persist-records.js';
import { liveSessionOf, SessionMembership, sharedBase } from './session-membership.js';
import { sessionBaseOf } from './session-tracker.js';

const JANES_RIG = 'rig-jane';
const JOHNS_RIG = 'rig-john';
const KEY = '12345:0';
const HASH = `hub:session-members:${KEY}`;

function event(over: Partial<SessionEvent> = {}): SessionEvent {
  return {
    active: true,
    ts: 1_000,
    client_id: JANES_RIG,
    track_name: 'limerock',
    player_car_name: 'Mazda MX-5',
    player_car_idx: 3,
    session_type: 'Race',
    wall_clock_time: '12:00',
    sub_session_id: 12345,
    ...over,
  } as SessionEvent;
}

/** The base the router puts a client's event in (its session, or its own offline one). */
const routed = (e: SessionEvent) => sessionBaseOf(e, e.client_id ?? 'legacy');

function occupancy(
  carIdx: number,
  driverId: string | null,
  endedAt: number | null = null,
): OccupancyRecord {
  return {
    kind: 'occupancy',
    sessionKey: KEY,
    carIdx,
    driverId,
    driverName: null,
    startedAt: 1,
    endedAt,
    midStint: false,
  };
}

describe('liveSessionOf', () => {
  it(`should split the key into its base and session number ${TestTypes.UNIT}`, () => {
    expect(liveSessionOf('12345:2')).to.deep.equal({ key: '12345:2', base: '12345' });
  });

  it(`should keep a local base whole ${TestTypes.UNIT}`, () => {
    expect(liveSessionOf('local-1700000000000:0')?.base).to.equal('local-1700000000000');
  });

  it(`should be null with no live session ${TestTypes.UNIT}`, () => {
    expect(liveSessionOf(null)).to.equal(null);
  });
});

describe('sharedBase', () => {
  it(`should be the sub-session id ${TestTypes.UNIT}`, () => {
    expect(sharedBase(event())).to.equal('12345');
  });

  it(`should fall back to s and the session id ${TestTypes.UNIT}`, () => {
    expect(sharedBase(event({ sub_session_id: 0, session_id: 77 }))).to.equal('s77');
  });

  it(`should be null for an offline session, which no other client shares ${TestTypes.UNIT}`, () => {
    expect(sharedBase(event({ sub_session_id: 0, session_id: 0 }))).to.equal(null);
  });
});

describe('SessionMembership', () => {
  let redis: ReturnType<typeof fakeRedis>;
  let owners: Record<string, number>;
  let persist: SinonStub;
  let live: { key: string; base: string } | null;
  /** Live sessions opened after `live`. */
  let others: { key: string; base: string }[];
  let iracingAccounts: SinonStub;
  let logger: { info: SinonStub; warn: SinonStub };
  let members: SessionMembership;

  beforeEach(async () => {
    redis = fakeRedis();
    owners = { [JANES_RIG]: 7, [JOHNS_RIG]: 9 };
    persist = stub();
    live = { key: KEY, base: '12345' };
    others = [];
    iracingAccounts = stub().resolves([{ userId: 9, iracingId: '2000' }]);
    logger = { info: stub(), warn: stub() };
    members = new SessionMembership({
      redis,
      keyPrefix: 'hub',
      owners: { ownerOf: (id: string) => owners[id] ?? null },
      persist,
      liveSessions: () =>
        [live, ...others].filter((s): s is { key: string; base: string } => s !== null),
      iracingAccounts,
      logger: logger as unknown as NamespacedLogger,
    });
    await members.start();
  });

  afterEach(() => {
    members.stop();
    restore();
  });

  const hash = () => redis.hashes.get(HASH) ?? {};

  describe('by client', () => {
    it(`should bind the owner of the accepted client with its player car ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      expect(hash()).to.deep.equal({ '7': '3' });
      assert.calledOnceWithExactly(persist, {
        kind: 'user_session',
        sessionKey: KEY,
        userId: 7,
        source: 'client',
        carIdx: 3,
      });
    });

    it(`should bind a team-mate's client in the same sub-session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG, player_car_idx: 3 }),
        routed(event({ client_id: JOHNS_RIG, player_car_idx: 3 })),
      );

      expect(hash()).to.deep.equal({ '9': '3' });
    });

    it(`should not bind a client in another session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG, sub_session_id: 999 }),
        routed(event({ client_id: JOHNS_RIG, sub_session_id: 999 })),
      );

      expect(hash()).to.deep.equal({});
      assert.notCalled(persist);
    });

    it(`should not bind a second client's offline session ${TestTypes.ORCHESTRATION}`, async () => {
      live = { key: 'local-rig-jane-1000:0', base: 'local-rig-jane-1000' };
      const offline = { sub_session_id: 0, session_id: 0 };

      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG, ...offline }),
        routed(event({ client_id: JOHNS_RIG, ...offline })),
      );

      expect(redis.hashes.size).to.equal(0);
    });

    it(`should bind the client of its own offline session ${TestTypes.ORCHESTRATION}`, async () => {
      live = { key: 'local-rig-jane-1000:0', base: 'local-rig-jane-1000' };

      await members.onClientEvent(
        JANES_RIG,
        event({ sub_session_id: 0, session_id: 0 }),
        routed(event({ sub_session_id: 0, session_id: 0 })),
      );

      expect(redis.hashes.get('hub:session-members:local-rig-jane-1000:0')).to.deep.equal({
        '7': '3',
      });
    });

    it(`should not bind a client the router put in no session (over the cap) ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), null);

      expect(hash()).to.deep.equal({});
    });

    it(`should not bind an unregistered client ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(
        'anonymous',
        event({ client_id: 'anonymous' }),
        routed(event({ client_id: 'anonymous' })),
      );

      expect(hash()).to.deep.equal({});
    });

    it(`should persist a binding once however often the client reports ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      assert.calledOnce(persist);
    });

    it(`should bind clients already reporting when the session opens ${TestTypes.ORCHESTRATION}`, async () => {
      live = null;
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG }),
        routed(event({ client_id: JOHNS_RIG })),
      );
      expect(redis.hashes.size).to.equal(0);

      live = { key: KEY, base: '12345' };
      await members.onSessionStarted(KEY);

      expect(hash()).to.deep.equal({ '7': '3', '9': '3' });
    });

    it(`should forget a client that leaves the session ${TestTypes.ORCHESTRATION}`, async () => {
      live = null;
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(
        JANES_RIG,
        event({ active: false }),
        routed(event({ active: false })),
      );

      live = { key: KEY, base: '12345' };
      await members.onSessionStarted(KEY);

      expect(hash()).to.deep.equal({});
    });
  });

  describe('by iRacing ID', () => {
    it(`should bind a linked driver to the car they occupy ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy(occupancy(5, '2000'));

      expect(hash()).to.deep.equal({ '9': '5' });
      assert.calledOnceWithExactly(persist, {
        kind: 'user_session',
        sessionKey: KEY,
        userId: 9,
        source: 'iracing_id',
        carIdx: 5,
      });
    });

    it(`should not bind a driver nobody has linked ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy(occupancy(5, '3000'));

      expect(hash()).to.deep.equal({});
    });

    it(`should not bind on an occupancy that ended ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy(occupancy(5, '2000', 99));

      expect(hash()).to.deep.equal({});
    });

    it(`should ignore an occupancy from another session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy({ ...occupancy(5, '2000'), sessionKey: 'old:0' });

      expect(redis.hashes.size).to.equal(0);
    });

    it(`should retry loading the accounts with backoff ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers();
      const later = new SessionMembership({
        redis,
        keyPrefix: 'hub',
        owners: { ownerOf: () => null },
        persist,
        liveSessions: () =>
          [live, ...others].filter((s): s is { key: string; base: string } => s !== null),
        iracingAccounts: stub()
          .onFirstCall()
          .rejects(new Error('ECONNREFUSED'))
          .onSecondCall()
          .resolves([{ userId: 4, iracingId: '4000' }]),
        logger: logger as unknown as NamespacedLogger,
      });
      await later.start();
      await clock.tickAsync(2_000);
      await later.onOccupancy(occupancy(6, '4000'));
      expect(hash()).to.deep.equal({ '4': '6' });
      later.stop();
      clock.restore();
    });
  });

  describe('by schedule', () => {
    it(`should bind a linked schedule's member to the team's car ${TestTypes.ORCHESTRATION}`, async () => {
      await members.joinSchedule(KEY, 11, 4);
      expect(hash()).to.deep.equal({ '11': '4' });
      assert.calledOnceWithExactly(persist, {
        kind: 'user_session',
        sessionKey: KEY,
        userId: 11,
        source: 'schedule',
        carIdx: 4,
      });
      expect(await members.liveKeysOf(11)).to.deep.equal([KEY]);
    });

    it(`should release a member nothing else binds ${TestTypes.ORCHESTRATION}`, async () => {
      await members.joinSchedule(KEY, 11, 4);
      await members.release(KEY, 11);
      expect(hash()).to.deep.equal({});
    });

    it(`should keep a member their client or their driving still binds ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.joinSchedule(KEY, 7, 4);
      await members.release(KEY, 7);
      expect(hash()).to.have.property('7');

      await members.onOccupancy(occupancy(5, '2000'));
      await members.release(KEY, 9);
      expect(hash()).to.have.property('9');
    });
  });

  describe('#onJoined', () => {
    it(`should tell listeners when a user joins by client, with their car ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      members.onJoined(listener);

      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      assert.calledOnceWithExactly(listener, { sessionKey: KEY, userId: 7, carIdx: 3 });
    });

    it(`should tell listeners when a linked driver joins by iRacing ID ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      members.onJoined(listener);

      await members.onOccupancy(occupancy(5, '2000'));

      assert.calledOnceWithExactly(listener, { sessionKey: KEY, userId: 9, carIdx: 5 });
    });

    it(`should not count a binding by schedule as a join ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      members.onJoined(listener);

      await members.joinSchedule(KEY, 11, 4);

      assert.notCalled(listener);
    });

    it(`should tell listeners once per user per session, by client and iRacing ID alike ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      members.onJoined(listener);
      owners[JANES_RIG] = 9;

      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onOccupancy(occupancy(5, '2000'));

      assert.calledOnce(listener);
    });

    it(`should tell listeners again when the user joins the next session ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      members.onJoined(listener);
      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      await members.onSessionEnded(KEY);
      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      assert.calledTwice(listener);
    });

    it(`should log a failing listener and still tell the others ${TestTypes.ORCHESTRATION}`, async () => {
      const after = stub();
      members.onJoined(() => {
        throw new Error('boom');
      });
      members.onJoined(after);

      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      assert.calledOnce(after);
      assert.calledWithMatch(logger.warn, 'A session-joined listener failed');
    });

    it(`should stop telling a listener once unsubscribed ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      const off = members.onJoined(listener);
      off();

      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      assert.notCalled(listener);
    });
  });

  describe('#liveViewOf', () => {
    it(`should answer a member's car ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      expect(await members.liveViewOf(7)).to.deep.equal({ sessionKey: KEY, carIdx: 3 });
    });

    it(`should answer null for someone who is not a member ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await members.liveViewOf(7)).to.equal(null);
    });

    it(`should answer no car for a member whose car is unknown ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(
        JANES_RIG,
        event({ player_car_idx: undefined }),
        routed(event({ player_car_idx: undefined })),
      );
      expect(await members.liveViewOf(7)).to.deep.equal({ sessionKey: KEY, carIdx: null });
    });

    it(`should answer null with no live session ${TestTypes.ORCHESTRATION}`, async () => {
      live = null;
      expect(await members.liveViewOf(7)).to.equal(null);
    });
  });

  describe('across live sessions', () => {
    const OTHER = '777:0';
    const otherEvent = (over: Partial<SessionEvent> = {}) =>
      event({ sub_session_id: 777, ...over });

    beforeEach(() => {
      others = [{ key: OTHER, base: '777' }];
    });

    it(`should bind each client to the session it is in ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(JOHNS_RIG, otherEvent({ client_id: JOHNS_RIG }), '777');

      expect(hash()).to.deep.equal({ '7': '3' });
      expect(redis.hashes.get(`hub:session-members:${OTHER}`)).to.deep.equal({ '9': '3' });
    });

    it(`should answer each user's own session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(
        JOHNS_RIG,
        otherEvent({ client_id: JOHNS_RIG, player_car_idx: 5 }),
        '777',
      );

      expect(await members.liveViewOf(7)).to.deep.equal({ sessionKey: KEY, carIdx: 3 });
      expect(await members.liveViewOf(9)).to.deep.equal({ sessionKey: OTHER, carIdx: 5 });
    });

    it(`should answer the oldest live session for a user bound to two ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy({ ...occupancy(4, '2000'), sessionKey: OTHER });
      await members.onClientEvent(JOHNS_RIG, event({ client_id: JOHNS_RIG }), routed(event()));

      expect(await members.liveViewOf(9)).to.deep.equal({ sessionKey: KEY, carIdx: 3 });
    });

    it(`should move a user to their next session once the oldest ends ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy({ ...occupancy(4, '2000'), sessionKey: OTHER });
      await members.onClientEvent(JOHNS_RIG, event({ client_id: JOHNS_RIG }), routed(event()));
      live = null;

      expect(await members.liveViewOf(9)).to.deep.equal({ sessionKey: OTHER, carIdx: 4 });
    });

    it(`should list a car's clients per session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(JOHNS_RIG, otherEvent({ client_id: JOHNS_RIG }), '777');

      expect(members.clientsIn(KEY, 3)).to.deep.equal([JANES_RIG]);
      expect(members.clientsIn(OTHER, 3)).to.deep.equal([JOHNS_RIG]);
    });

    it(`should bind a linked driver in whichever live session they drive ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy({ ...occupancy(6, '2000'), sessionKey: OTHER });

      expect(redis.hashes.get(`hub:session-members:${OTHER}`)).to.deep.equal({ '9': '6' });
      expect(hash()).to.deep.equal({});
    });

    it(`should drop an unlinked account from the session it drove in ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy({ ...occupancy(6, '2000'), sessionKey: OTHER });

      await members.onIracingChange(9, '2000', null);

      expect(redis.hashes.get(`hub:session-members:${OTHER}`)).to.deep.equal({});
    });

    it(`should keep one session's occupants when another session opens ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy({ ...occupancy(6, '2000'), sessionKey: OTHER });
      await members.onSessionStarted(KEY);

      await members.onIracingChange(9, '2000', null);

      expect(redis.hashes.get(`hub:session-members:${OTHER}`)).to.deep.equal({});
    });
  });

  describe('session end', () => {
    it(`should let the ended session's members expire after an hour ${TestTypes.EXTERNAL}`, async () => {
      await members.onSessionEnded(KEY);
      expect(redis.ttl.get(HASH)).to.equal(3600);
    });
  });

  describe('#clientsIn', () => {
    it(`should list the accepted client in its car ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      expect(members.clientsIn(KEY, 3)).to.deep.equal([JANES_RIG]);
    });

    it(`should list a team-mate's client sharing the session in the same car ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG }),
        routed(event({ client_id: JOHNS_RIG })),
      );

      expect(members.clientsIn(KEY, 3)).to.deep.equal([JANES_RIG, JOHNS_RIG]);
    });

    it(`should leave out a client in another car ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG, player_car_idx: 5 }),
        routed(event({ client_id: JOHNS_RIG, player_car_idx: 5 })),
      );

      expect(members.clientsIn(KEY, 3)).to.deep.equal([]);
    });

    it(`should leave out a client in another session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG, sub_session_id: 999 }),
        routed(event({ client_id: JOHNS_RIG, sub_session_id: 999 })),
      );

      expect(members.clientsIn(KEY, 3)).to.deep.equal([]);
    });

    it(`should leave out a client whose session ended ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      await members.onClientEvent(
        JANES_RIG,
        event({ active: false }),
        routed(event({ active: false })),
      );

      expect(members.clientsIn(KEY, 3)).to.deep.equal([]);
    });

    it(`should list no clients for the field view ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      expect(members.clientsIn(KEY, null)).to.deep.equal([]);
    });

    it(`should list no clients with no live session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(JANES_RIG, event(), routed(event()));
      live = null;

      expect(members.clientsIn(KEY, 3)).to.deep.equal([]);
    });
  });

  describe('publishing joins', () => {
    it(`should tell other servers when a user joins ${TestTypes.EXTERNAL}`, async () => {
      await members.onOccupancy(occupancy(5, '2000'));

      expect(redis.published).to.deep.equal([
        {
          channel: 'hub:session-members:changed',
          message: JSON.stringify({ sessionKey: KEY, userId: 9 }),
        },
      ]);
    });

    it(`should publish nothing for a user who is already a member ${TestTypes.EXTERNAL}`, async () => {
      await members.onOccupancy(occupancy(5, '2000'));
      await members.onOccupancy(occupancy(5, '2000'));

      expect(redis.published).to.have.length(1);
    });
  });

  describe('#forgetIracing', () => {
    it(`should keep a cleared account's user in the live session it bound them to ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy(occupancy(5, '2000'));

      members.forgetIracing(9, '2000');

      expect(hash()).to.deep.equal({ '9': '5' });
      // Only the join was published: nothing was removed.
      expect(redis.published).to.have.length(1);
    });

    it(`should stop binding the cleared account's driving ${TestTypes.ORCHESTRATION}`, async () => {
      members.forgetIracing(9, '2000');

      await members.onOccupancy(occupancy(5, '2000'));

      expect(hash()).to.deep.equal({});
    });

    it(`should leave the account to a user who has since linked it ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onIracingChange(4, null, '2000');

      members.forgetIracing(9, '2000');
      await members.onOccupancy(occupancy(5, '2000'));

      expect(hash()).to.deep.equal({ '4': '5' });
    });
  });

  describe('#onIracingChange', () => {
    it(`should bind a newly linked user driving in the live session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy(occupancy(5, '3000'));

      await members.onIracingChange(4, null, '3000');

      expect(hash()).to.deep.equal({ '4': '5' });
    });

    it(`should drop a user whose unlinked account was all that bound them ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onOccupancy(occupancy(5, '2000'));

      await members.onIracingChange(9, '2000', null);

      expect(hash()).to.deep.equal({});
      // The first publish is the join, the last the removal.
      expect(redis.published.at(-1)).to.deep.equal({
        channel: 'hub:session-members:changed',
        message: JSON.stringify({ sessionKey: KEY, userId: 9 }),
      });
      expect(redis.published).to.have.length(2);
    });

    it(`should keep a user whose own client is in the session ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onClientEvent(
        JOHNS_RIG,
        event({ client_id: JOHNS_RIG }),
        routed(event({ client_id: JOHNS_RIG })),
      );
      await members.onOccupancy(occupancy(5, '2000'));

      await members.onIracingChange(9, '2000', null);

      expect(hash()).to.have.property('9');
      // Only the join was published: nothing was removed.
      expect(redis.published).to.have.length(1);
    });

    it(`should stop binding an unlinked account's driving ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onIracingChange(9, '2000', null);

      await members.onOccupancy(occupancy(5, '2000'));

      expect(hash()).to.deep.equal({});
    });

    it(`should change nothing in the live session for an account not driving in it ${TestTypes.ORCHESTRATION}`, async () => {
      await members.onIracingChange(9, '2000', null);

      expect(redis.published).to.deep.equal([]);
    });
  });

  describe('Redis failures', () => {
    it(`should log and still persist the binding when Redis is down ${TestTypes.ORCHESTRATION}`, async () => {
      redis.hsetnx = stub().rejects(new Error('ECONNREFUSED'));

      await members.onClientEvent(JANES_RIG, event(), routed(event()));

      assert.calledOnce(logger.warn);
      assert.calledOnce(persist);
    });

    it(`should log a failed expiry and carry on ${TestTypes.ORCHESTRATION}`, async () => {
      redis.expire = stub().rejects(new Error('ECONNREFUSED'));

      await members.onSessionEnded(KEY);

      assert.calledOnce(logger.warn);
    });
  });
});
