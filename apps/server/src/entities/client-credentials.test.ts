import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  clientAclRules,
  ClientCredentials,
  CredentialsError,
  issue,
  usernameOf,
} from './client-credentials.js';

const START_SH = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'infra',
  'redis',
  'start.sh',
);
const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';

describe('client Redis rules', () => {
  it(`should match the shared iracing-client user in infra/redis/start.sh ${TestTypes.UNIT}`, () => {
    const line = /^user iracing-client on >\S+ (.+)$/m.exec(readFileSync(START_SH, 'utf8'));
    expect(line, 'the iracing-client line in start.sh').to.not.equal(null);
    expect(line![1].trim()).to.equal(clientAclRules('*').join(' '));
  });

  it(`should name a client's user after its id ${TestTypes.UNIT}`, () => {
    expect(usernameOf(CLIENT)).to.equal(`client-${CLIENT}`);
  });

  it(`should issue a 43-character password and its SHA-256 ${TestTypes.UNIT}`, () => {
    const { password, hash } = issue();
    expect(password).to.match(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).to.equal(createHash('sha256').update(password).digest('hex'));
  });

  it(`should issue a different password each time ${TestTypes.UNIT}`, () => {
    expect(issue().password).to.not.equal(issue().password);
  });
});

// Contract: ioredis 5.11.1 (`call`, `pipeline(commands).exec()` → [err, result][]), Redis 7 ACL.
describe('ClientCredentials', () => {
  let call: SinonStub;
  let exec: SinonStub;
  let pipeline: SinonStub;
  let redis: EventEmitter & { call: SinonStub; pipeline: SinonStub };
  let hashes: SinonStub;
  let logger: { info: SinonStub; warn: SinonStub };
  let credentials: ClientCredentials;

  beforeEach(() => {
    call = stub().resolves('OK');
    exec = stub();
    pipeline = stub().returns({ exec });
    redis = Object.assign(new EventEmitter(), { call, pipeline });
    hashes = stub().resolves([
      { clientId: 'a', hash: 'h-a' },
      { clientId: 'b', hash: 'h-b' },
    ]);
    logger = { info: stub(), warn: stub() };
    credentials = new ClientCredentials({
      redis: redis as never,
      hashes,
      logger: logger as unknown as NamespacedLogger,
    });
  });

  afterEach(() => {
    credentials.stop();
    restore();
  });

  describe('#apply', () => {
    it(`should set the client's user with the password and the client rules ${TestTypes.EXTERNAL}`, async () => {
      await credentials.apply(CLIENT, 'pw');
      assert.calledOnceWithExactly(
        call,
        'ACL',
        'SETUSER',
        `client-${CLIENT}`,
        'reset',
        'on',
        '>pw',
        ...clientAclRules(CLIENT),
      );
    });

    it(`should answer CredentialsError when Redis refuses ${TestTypes.EXTERNAL}`, async () => {
      call.rejects(new Error('NOPERM'));
      const err = await credentials.apply(CLIENT, 'pw').catch((e: unknown) => e);
      expect(err).to.be.instanceOf(CredentialsError);
      expect((err as CredentialsError).statusCode).to.equal(503);
    });
  });

  describe('#revoke', () => {
    it(`should delete the client's user ${TestTypes.EXTERNAL}`, async () => {
      await credentials.revoke(CLIENT);
      assert.calledOnceWithExactly(call, 'ACL', 'DELUSER', `client-${CLIENT}`);
    });

    it(`should log a failure and not throw ${TestTypes.EXTERNAL}`, async () => {
      call.rejects(new Error('ECONNREFUSED'));
      await credentials.revoke(CLIENT);
      assert.calledOnce(logger.warn);
    });
  });

  describe('#rebuild', () => {
    beforeEach(() => {
      exec.onFirstCall().resolves([
        [null, 'OK'],
        [null, 'OK'],
        [
          null,
          ['default', 'iengineer-server', 'iracing-client', 'client-a', 'client-b', 'client-gone'],
        ],
      ]);
      exec.onSecondCall().resolves([[null, 1]]);
    });

    it(`should restore every registered client's user from its hash ${TestTypes.EXTERNAL}`, async () => {
      await credentials.rebuild();
      expect(pipeline.firstCall.args[0]).to.deep.equal([
        ['acl', 'SETUSER', 'client-a', 'reset', 'on', '#h-a', ...clientAclRules('a')],
        ['acl', 'SETUSER', 'client-b', 'reset', 'on', '#h-b', ...clientAclRules('b')],
        ['acl', 'USERS'],
      ]);
    });

    it(`should delete only client users nobody has registered ${TestTypes.EXTERNAL}`, async () => {
      await credentials.rebuild();
      expect(pipeline.secondCall.args[0]).to.deep.equal([['acl', 'DELUSER', 'client-gone']]);
    });

    it(`should send no deletions when nothing is stale ${TestTypes.EXTERNAL}`, async () => {
      exec.onFirstCall().resolves([
        [null, 'OK'],
        [null, 'OK'],
        [null, ['default', 'client-a', 'client-b']],
      ]);
      await credentials.rebuild();
      assert.calledOnce(pipeline);
    });

    it(`should log and throw when Redis refuses a command ${TestTypes.EXTERNAL}`, async () => {
      exec.onFirstCall().resolves([
        [new Error('NOPERM'), null],
        [null, 'OK'],
        [null, []],
      ]);
      const err = await credentials.rebuild().catch((e: unknown) => e);
      expect(String(err)).to.include('NOPERM');
      assert.calledOnce(logger.warn);
    });
  });

  describe('server version', () => {
    let clearHashes: SinonStub;

    beforeEach(() => {
      clearHashes = stub().resolves(2);
      credentials = new ClientCredentials({
        redis: redis as never,
        hashes,
        logger: logger as unknown as NamespacedLogger,
        version: { current: '2.0.0', key: 'hub:server-version', clearHashes },
      });
      exec.resolves([[null, ['default']]]);
      call.withArgs('GET', 'hub:server-version').resolves(null);
    });

    it(`should record the version and clear nothing on a first start ${TestTypes.ORCHESTRATION}`, async () => {
      await credentials.rebuild();
      assert.notCalled(clearHashes);
      assert.calledWith(call, 'SET', 'hub:server-version', '2.0.0');
    });

    it(`should do nothing when the version is the same ${TestTypes.ORCHESTRATION}`, async () => {
      call.withArgs('GET', 'hub:server-version').resolves('2.0.0');
      await credentials.rebuild();
      assert.notCalled(clearHashes);
      assert.neverCalledWith(call, 'SET');
    });

    it(`should clear every client's hash before restoring users when the version changed ${TestTypes.ORCHESTRATION}`, async () => {
      call.withArgs('GET', 'hub:server-version').resolves('1.4.2');
      await credentials.rebuild();
      assert.calledOnce(clearHashes);
      assert.callOrder(clearHashes, hashes);
      assert.calledWith(call, 'SET', 'hub:server-version', '2.0.0');
    });

    it(`should not record the new version when clearing fails, so the next attempt tries again ${TestTypes.ORCHESTRATION}`, async () => {
      call.withArgs('GET', 'hub:server-version').resolves('1.4.2');
      clearHashes.onFirstCall().rejects(new Error('db down'));
      await credentials.rebuild().catch(() => undefined);
      assert.neverCalledWith(call, 'SET');
      await credentials.rebuild();
      assert.calledTwice(clearHashes);
      assert.calledWith(call, 'SET', 'hub:server-version', '2.0.0');
    });

    it(`should check once when two rebuilds start together ${TestTypes.ORCHESTRATION}`, async () => {
      call.withArgs('GET', 'hub:server-version').resolves('1.4.2');
      await Promise.all([credentials.rebuild(), credentials.rebuild()]);
      assert.calledOnce(clearHashes);
    });

    it(`should check only once, not on every reconnect ${TestTypes.ORCHESTRATION}`, async () => {
      await credentials.rebuild();
      await credentials.rebuild();
      assert.calledOnce(call.withArgs('GET', 'hub:server-version'));
    });
  });

  describe('#start', () => {
    beforeEach(() => {
      exec.resolves([
        [null, 'OK'],
        [null, 'OK'],
        [null, []],
      ]);
    });

    it(`should rebuild at once ${TestTypes.ORCHESTRATION}`, async () => {
      await credentials.start();
      assert.calledOnce(hashes);
    });

    it(`should rebuild again after Redis reconnects ${TestTypes.ORCHESTRATION}`, async () => {
      await credentials.start();
      redis.emit('ready');
      await new Promise((r) => setImmediate(r));
      assert.calledTwice(hashes);
    });

    it(`should stop rebuilding on reconnects once stopped ${TestTypes.ORCHESTRATION}`, async () => {
      await credentials.start();
      credentials.stop();
      redis.emit('ready');
      await new Promise((r) => setImmediate(r));
      assert.calledOnce(hashes);
    });

    it(`should retry with backoff until the first rebuild works ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers();
      hashes.onFirstCall().rejects(new Error('ECONNREFUSED'));
      await credentials.start();
      await clock.tickAsync(2_000);
      assert.calledTwice(hashes);
      clock.restore();
    });
  });
});
