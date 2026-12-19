import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { Redis, RedisOptions } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { RedisService, retryDelay, type RedisFactory } from './redis-service.js';

const URL = 'redis://redis.test:6379';
const MAX_RETRY_DELAY_MS = 15_000;

type FakeRedis = EventEmitter & {
  status: string;
  ping: SinonStub;
  quit: SinonStub;
  duplicate: SinonStub;
};

/** Stands in for an ioredis client: the service only listens for events and calls ping, quit and duplicate. */
function createFakeRedis(): FakeRedis {
  const conn = new EventEmitter() as FakeRedis;
  conn.status = 'ready';
  conn.ping = stub().resolves('PONG');
  conn.quit = stub().resolves('OK');
  conn.duplicate = stub().callsFake(() => createFakeRedis());
  return conn;
}

function createLogger() {
  return {
    info: stub(),
    warn: stub(),
    error: stub(),
    debug: stub(),
  } as unknown as NamespacedLogger;
}

describe('retryDelay', () => {
  it(`should return 1000 ms when the attempt is 0 ${TestTypes.UNIT}`, () => {
    expect(retryDelay(0, MAX_RETRY_DELAY_MS)).to.equal(1000);
  });

  it(`should return 2000 ms when the attempt is 1 ${TestTypes.UNIT}`, () => {
    expect(retryDelay(1, MAX_RETRY_DELAY_MS)).to.equal(2000);
  });

  it(`should return 8000 ms when the attempt is 3 ${TestTypes.UNIT}`, () => {
    expect(retryDelay(3, MAX_RETRY_DELAY_MS)).to.equal(8000);
  });

  it(`should return the cap when the doubled delay passes it ${TestTypes.UNIT}`, () => {
    expect(retryDelay(4, MAX_RETRY_DELAY_MS)).to.equal(15_000);
  });

  it(`should return the delay when it equals the cap exactly ${TestTypes.UNIT}`, () => {
    expect(retryDelay(4, 16_000)).to.equal(16_000);
  });

  it(`should return the cap when the cap is below the first delay ${TestTypes.UNIT}`, () => {
    expect(retryDelay(0, 500)).to.equal(500);
  });

  it(`should return the cap when the attempt is large enough to overflow to Infinity ${TestTypes.UNIT}`, () => {
    expect(retryDelay(2000, MAX_RETRY_DELAY_MS)).to.equal(15_000);
  });
});

// Contract: ioredis 5.11.1 (RedisOptions.retryStrategy, Redis#status, Redis#duplicate, Redis#quit, PING reply 'PONG').
describe('RedisService', () => {
  let command: FakeRedis;
  let factory: SinonStub<Parameters<RedisFactory>, ReturnType<RedisFactory>>;

  function createService(maxRetryDelayMs = MAX_RETRY_DELAY_MS) {
    return new RedisService({ url: URL, maxRetryDelayMs }, createLogger(), factory);
  }

  function retryStrategy(): (attempt: number) => number {
    const options: RedisOptions = factory.firstCall.args[1];
    return options.retryStrategy as (attempt: number) => number;
  }

  beforeEach(() => {
    command = createFakeRedis();
    factory = stub<Parameters<RedisFactory>, ReturnType<RedisFactory>>().returns(
      command as unknown as Redis,
    );
  });

  afterEach(() => {
    restore();
  });

  describe('#constructor', () => {
    it(`should open the command connection with the configured URL ${TestTypes.EXTERNAL}`, () => {
      const service = createService();

      assert.calledOnce(factory);
      expect(factory.firstCall.args[0]).to.equal(URL);
      expect(service.command).to.equal(command);
    });

    it(`should pass a retry strategy that waits 2000 ms on the first reconnect ${TestTypes.EXTERNAL}`, () => {
      createService();

      expect(retryStrategy()(1)).to.equal(2000);
    });

    it(`should pass a retry strategy that doubles the delay on each attempt ${TestTypes.EXTERNAL}`, () => {
      createService();

      expect(retryStrategy()(3)).to.equal(8000);
    });

    it(`should pass a retry strategy capped at maxRetryDelayMs ${TestTypes.EXTERNAL}`, () => {
      createService(5000);

      expect(retryStrategy()(10)).to.equal(5000);
    });

    it(`should pass a retry strategy that never gives up when the attempts keep growing ${TestTypes.EXTERNAL}`, () => {
      createService();

      expect(retryStrategy()(10_000)).to.equal(15_000);
    });

    it(`should not throw when the command connection emits 'error' ${TestTypes.EXTERNAL}`, () => {
      createService();

      expect(() =>
        command.emit('error', new Error('connect ECONNREFUSED 127.0.0.1:6379')),
      ).not.to.throw();
    });
  });

  describe('#duplicate', () => {
    it(`should return a connection duplicated from the command connection ${TestTypes.EXTERNAL}`, () => {
      const dup = createFakeRedis();
      command.duplicate.returns(dup);
      const service = createService();

      const conn = service.duplicate('stream:live');

      assert.calledOnceWithExactly(command.duplicate);
      expect(conn).to.equal(dup);
    });

    it(`should not throw when a duplicated connection emits 'error' ${TestTypes.EXTERNAL}`, () => {
      const dup = createFakeRedis();
      command.duplicate.returns(dup);
      const service = createService();
      service.duplicate('stream:live');

      expect(() => dup.emit('error', new Error('read ECONNRESET'))).not.to.throw();
    });
  });

  describe('#ready', () => {
    it(`should return true when the command connection status is 'ready' ${TestTypes.EXTERNAL}`, () => {
      command.status = 'ready';

      expect(createService().ready()).to.equal(true);
    });

    ['wait', 'connecting', 'connect', 'reconnecting', 'close', 'end'].forEach((status) => {
      it(`should return false when the command connection status is '${status}' ${TestTypes.EXTERNAL}`, () => {
        command.status = status;

        expect(createService().ready()).to.equal(false);
      });
    });
  });

  describe('#ping', () => {
    let clock: SinonFakeTimers;

    beforeEach(() => {
      clock = useFakeTimers();
    });

    it(`should send PING on the command connection ${TestTypes.EXTERNAL}`, async () => {
      await createService().ping(1000);

      assert.calledOnceWithExactly(command.ping);
    });

    it(`should resolve true when Redis replies 'PONG' ${TestTypes.EXTERNAL}`, async () => {
      command.ping.resolves('PONG');

      expect(await createService().ping(1000)).to.equal(true);
    });

    it(`should resolve false when Redis replies something other than 'PONG' ${TestTypes.EXTERNAL}`, async () => {
      command.ping.resolves('hello');

      expect(await createService().ping(1000)).to.equal(false);
    });

    it(`should resolve false when PING rejects because the connection is closed ${TestTypes.EXTERNAL}`, async () => {
      command.ping.rejects(new Error('Connection is closed.'));

      expect(await createService().ping(1000)).to.equal(false);
    });

    it(`should resolve false when PING does not answer within the timeout ${TestTypes.EXTERNAL}`, async () => {
      command.ping.returns(new Promise(() => {}));

      const result = createService().ping(1000);
      await clock.tickAsync(1000);

      expect(await result).to.equal(false);
    });

    it(`should still be waiting one millisecond before the timeout ${TestTypes.EXTERNAL}`, async () => {
      command.ping.returns(new Promise(() => {}));
      let settled = false;

      void createService()
        .ping(1000)
        .then(() => (settled = true));
      await clock.tickAsync(999);

      expect(settled).to.equal(false);
    });

    it(`should leave no timer behind when Redis replies before the timeout ${TestTypes.EXTERNAL}`, async () => {
      command.ping.resolves('PONG');

      await createService().ping(1000);

      expect(clock.countTimers()).to.equal(0);
    });
  });

  describe('#close', () => {
    it(`should quit the command connection when nothing was duplicated ${TestTypes.EXTERNAL}`, async () => {
      await createService().close();

      assert.calledOnceWithExactly(command.quit);
    });

    it(`should quit every duplicated connection and the command connection ${TestTypes.EXTERNAL}`, async () => {
      const first = createFakeRedis();
      const second = createFakeRedis();
      command.duplicate.onFirstCall().returns(first).onSecondCall().returns(second);
      const service = createService();
      service.duplicate('stream:live');
      service.duplicate('camera-sub');

      await service.close();

      assert.calledOnce(command.quit);
      assert.calledOnce(first.quit);
      assert.calledOnce(second.quit);
    });

    it(`should resolve when one connection's quit rejects ${TestTypes.EXTERNAL}`, async () => {
      command.quit.rejects(new Error('Connection is closed.'));
      const service = createService();

      await service.close();
    });

    it(`should still quit the other connections when one quit rejects ${TestTypes.EXTERNAL}`, async () => {
      const dup = createFakeRedis();
      command.duplicate.returns(dup);
      command.quit.rejects(new Error('Connection is closed.'));
      const service = createService();
      service.duplicate('stream:live');

      await service.close();

      assert.calledOnce(dup.quit);
    });
  });
});
