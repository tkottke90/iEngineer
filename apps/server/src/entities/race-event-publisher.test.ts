import { expect } from 'chai';
import { assert, restore, stub } from 'sinon';
import type { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { RaceEvent, RaceState as RaceStateSnapshot } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { RaceEventPublisher } from './race-event-publisher.js';

// Contract: ioredis 5.11.1. PUBLISH replies the number of subscribers that received the message; LPUSH replies the
// list length; LTRIM and SETEX reply 'OK'; EXPIRE replies 1 when the timeout was set (0 when the key is gone); LRANGE
// replies the elements as strings, head first (newest, for an LPUSH ring). A dropped connection rejects every command
// with an Error ('Connection is closed.').

function createRedis() {
  return {
    publish: stub().resolves(2),
    lpush: stub().resolves(1),
    ltrim: stub().resolves('OK'),
    expire: stub().resolves(1),
    setex: stub().resolves('OK'),
    lrange: stub().resolves([]),
  };
}

type FakeRedis = ReturnType<typeof createRedis>;

function createLogger() {
  return {
    warn: stub(),
    error: stub(),
    info: stub(),
    debug: stub(),
  } as unknown as NamespacedLogger;
}

function event(overrides: Partial<RaceEvent> = {}): RaceEvent {
  return {
    type: 'hero:pit_entry',
    sessionId: '555:0',
    sessionTime: 1234.5,
    lapNumber: 12,
    lapDistPct: 0.97,
    payload: { lapNumber: 12, carIdx: 3 },
    ...overrides,
  };
}

const SNAPSHOT = {
  session: { sessionId: '555:0', sessionPhase: 'Racing' },
  field: { 3: { carIdx: 3, position: 1 } },
  hero: null,
  signals: { pitWindowOpen: false, activeBattles: [], gaps: [] },
} as unknown as RaceStateSnapshot;

describe('RaceEventPublisher', () => {
  let redis: FakeRedis;
  let publisher: RaceEventPublisher;

  beforeEach(() => {
    redis = createRedis();
    publisher = new RaceEventPublisher(redis as unknown as Redis, createLogger());
  });

  afterEach(() => {
    restore();
  });

  describe('keys', () => {
    it(`should use the hub's channel and ring key when no prefix is given ${TestTypes.UNIT}`, () => {
      expect(publisher.channel).to.equal('hub:events');
      expect(publisher.ringKey('555:0')).to.equal('hub:events:ring:555:0');
    });

    it(`should start the channel and ring key with the configured prefix ${TestTypes.UNIT}`, () => {
      const prefixed = new RaceEventPublisher(redis as unknown as Redis, createLogger(), 'srv');

      expect(prefixed.channel).to.equal('srv:events');
      expect(prefixed.ringKey('555:0')).to.equal('srv:events:ring:555:0');
    });
  });

  describe('onPublish', () => {
    it(`should call each listener with the event once Redis has it ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      publisher.onPublish(listener);

      await publisher.publish(event(), '555:0', 1);

      assert.calledOnceWithExactly(listener, event());
      assert.callOrder(redis.publish, listener);
    });

    it(`should log a failing listener and still call the others ${TestTypes.ORCHESTRATION}`, async () => {
      const logger = createLogger();
      const quiet = new RaceEventPublisher(redis as unknown as Redis, logger);
      const after = stub();
      quiet.onPublish(() => {
        throw new Error('boom');
      });
      quiet.onPublish(after);

      await quiet.publish(event(), '555:0', 1);

      assert.calledOnce(after);
      assert.calledWithMatch(
        logger.warn as unknown as ReturnType<typeof stub>,
        'Race event listener failed',
        {
          type: 'hero:pit_entry',
        },
      );
    });

    it(`should stop calling a listener once it is removed ${TestTypes.ORCHESTRATION}`, async () => {
      const listener = stub();
      const remove = publisher.onPublish(listener);

      remove();
      await publisher.publish(event(), '555:0', 1);

      assert.notCalled(listener);
    });
  });

  describe('publish to the history', () => {
    it(`should enqueue the event for PostgreSQL with the session key and detection time ${TestTypes.ORCHESTRATION}`, async () => {
      const persist = stub();
      const keeping = new RaceEventPublisher(
        redis as unknown as Redis,
        createLogger(),
        'hub',
        persist,
      );

      await keeping.publish(event(), '555:0', 1_700_000_000_000);

      assert.calledOnceWithExactly(persist, {
        kind: 'race_event',
        sessionKey: '555:0',
        ts: 1_700_000_000_000,
        type: 'hero:pit_entry',
        sessionTime: 1234.5,
        lap: 12,
        lapDistPct: 0.97,
        carIdx: 3,
        payload: { lapNumber: 12, carIdx: 3 },
      });
    });

    it(`should record no car for an event whose payload names none ${TestTypes.ORCHESTRATION}`, async () => {
      const persist = stub();
      const keeping = new RaceEventPublisher(
        redis as unknown as Redis,
        createLogger(),
        'hub',
        persist,
      );

      await keeping.publish(event({ type: 'session:flag_yellow', payload: {} }), '555:0', 1);

      assert.calledWithMatch(persist, { carIdx: null });
    });

    it(`should record the envelope's car for an event whose payload names none ${TestTypes.ORCHESTRATION}`, async () => {
      const persist = stub();
      const keeping = new RaceEventPublisher(
        redis as unknown as Redis,
        createLogger(),
        'hub',
        persist,
      );

      await keeping.publish(
        event({ type: 'hero:lap_complete', carIdx: 5, payload: {} }),
        '555:0',
        1,
      );

      assert.calledWithMatch(persist, { carIdx: 5 });
    });

    it(`should enqueue the event even when Redis is down ${TestTypes.ORCHESTRATION}`, async () => {
      const persist = stub();
      redis.publish.rejects(new Error('Connection is closed.'));
      redis.lpush.rejects(new Error('Connection is closed.'));
      const keeping = new RaceEventPublisher(
        redis as unknown as Redis,
        createLogger(),
        'hub',
        persist,
      );

      await keeping.publish(event(), '555:0', 1).catch(() => {});

      assert.calledOnce(persist);
    });
  });

  describe('publish', () => {
    it(`should publish the event as JSON on the events channel ${TestTypes.EXTERNAL}`, async () => {
      await publisher.publish(event(), '555:0', Date.now());

      assert.calledOnceWithExactly(redis.publish, 'hub:events', JSON.stringify(event()));
    });

    it(`should push the event onto the session's ring, trim it to 100 and expire it after 7200 s, in that order ${TestTypes.EXTERNAL}`, async () => {
      await publisher.publish(event(), '555:0', Date.now());

      assert.calledOnceWithExactly(redis.lpush, 'hub:events:ring:555:0', JSON.stringify(event()));
      assert.calledOnceWithExactly(redis.ltrim, 'hub:events:ring:555:0', 0, 99);
      assert.calledOnceWithExactly(redis.expire, 'hub:events:ring:555:0', 7200);
      assert.callOrder(redis.lpush, redis.ltrim, redis.expire);
    });

    it(`should key the ring by the sessionId argument, not the event's own sessionId ${TestTypes.EXTERNAL}`, async () => {
      await publisher.publish(event({ sessionId: 'other' }), '555:0', Date.now());

      assert.calledWith(redis.lpush, 'hub:events:ring:555:0');
    });

    it(`should publish and push under the configured prefix ${TestTypes.EXTERNAL}`, async () => {
      const prefixed = new RaceEventPublisher(redis as unknown as Redis, createLogger(), 'srv');

      await prefixed.publish(event(), '555:0', Date.now());

      assert.calledWith(redis.publish, 'srv:events');
      assert.calledWith(redis.lpush, 'srv:events:ring:555:0');
    });

    it(`should resolve when nobody is subscribed to the channel ${TestTypes.EXTERNAL}`, async () => {
      redis.publish.resolves(0);

      await publisher.publish(event(), '555:0', Date.now());

      assert.calledOnce(redis.lpush);
    });

    it(`should reject when the publish fails ${TestTypes.EXTERNAL}`, async () => {
      redis.publish.rejects(new Error('Connection is closed.'));

      const err = await publisher.publish(event(), '555:0', Date.now()).catch((e: Error) => e);

      expect(err).to.be.instanceOf(Error).with.property('message', 'Connection is closed.');
    });

    it(`should reject and neither trim nor expire the ring when the push fails ${TestTypes.EXTERNAL}`, async () => {
      redis.lpush.rejects(new Error('Connection is closed.'));

      const err = await publisher.publish(event(), '555:0', Date.now()).catch((e: Error) => e);

      expect(err).to.be.instanceOf(Error).with.property('message', 'Connection is closed.');
      assert.notCalled(redis.ltrim);
      assert.notCalled(redis.expire);
    });
  });

  describe('writeRaceState', () => {
    it(`should write the snapshot as JSON to the session key and the latest key with a 7200 s TTL ${TestTypes.EXTERNAL}`, async () => {
      await publisher.writeRaceState('555:0', SNAPSHOT);

      assert.calledTwice(redis.setex);
      assert.calledWithExactly(redis.setex, 'hub:race-state:555:0', 7200, JSON.stringify(SNAPSHOT));
      assert.calledWithExactly(
        redis.setex,
        'hub:race-state:latest',
        7200,
        JSON.stringify(SNAPSHOT),
      );
    });

    it(`should write under the configured prefix ${TestTypes.EXTERNAL}`, async () => {
      const prefixed = new RaceEventPublisher(redis as unknown as Redis, createLogger(), 'srv');

      await prefixed.writeRaceState('555:0', SNAPSHOT);

      assert.calledWith(redis.setex, 'srv:race-state:555:0');
      assert.calledWith(redis.setex, 'srv:race-state:latest');
    });

    it(`should reject when a write fails ${TestTypes.EXTERNAL}`, async () => {
      redis.setex.onSecondCall().rejects(new Error('Connection is closed.'));

      const err = await publisher.writeRaceState('555:0', SNAPSHOT).catch((e: Error) => e);

      expect(err).to.be.instanceOf(Error).with.property('message', 'Connection is closed.');
    });
  });

  describe('recent', () => {
    it(`should read the newest count entries of the session's ring ${TestTypes.EXTERNAL}`, async () => {
      await publisher.recent('555:0', 20);

      assert.calledOnceWithExactly(redis.lrange, 'hub:events:ring:555:0', 0, 19);
    });

    it(`should return the parsed events in ring order, newest first ${TestTypes.EXTERNAL}`, async () => {
      const newer = event({ type: 'hero:pit_exit', sessionTime: 1260 });
      const older = event();
      redis.lrange.resolves([JSON.stringify(newer), JSON.stringify(older)]);

      const events = await publisher.recent('555:0', 20);

      expect(events).to.deep.equal([newer, older]);
    });

    it(`should return an empty list when the ring does not exist ${TestTypes.EXTERNAL}`, async () => {
      redis.lrange.resolves([]);

      expect(await publisher.recent('555:0', 20)).to.deep.equal([]);
    });

    it(`should reject when an entry is not JSON ${TestTypes.EXTERNAL}`, async () => {
      redis.lrange.resolves(['not json']);

      const err = await publisher.recent('555:0', 20).catch((e: Error) => e);

      expect(err).to.be.instanceOf(SyntaxError);
    });

    it(`should reject when the read fails ${TestTypes.EXTERNAL}`, async () => {
      redis.lrange.rejects(new Error('Connection is closed.'));

      const err = await publisher.recent('555:0', 20).catch((e: Error) => e);

      expect(err).to.be.instanceOf(Error).with.property('message', 'Connection is closed.');
    });
  });
});
