import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { ClientRow } from '../dao/clients.dao.js';
import { ClientError, ClientRegistry } from './client-registry.js';

const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
const OTHER = '0b9e8d7c-6a5b-4c3d-8e2f-9a8b7c6d5e4f';

const row = (clientId: string, userId: number): ClientRow => ({
  clientId,
  userId,
  registeredAt: new Date(0),
  redisPasswordHash: null,
  lastSeenAt: null,
  clientVersion: null,
});

describe('ClientRegistry', () => {
  let findAll: SinonStub;
  let register: SinonStub;
  let removeOwned: SinonStub;
  let removeAndRemember: SinonStub;
  let logger: { warn: SinonStub; info: SinonStub };
  let registry: ClientRegistry;

  beforeEach(() => {
    findAll = stub().resolves([]);
    register = stub().resolves(row(CLIENT, 7));
    removeOwned = stub().resolves(true);
    removeAndRemember = stub().resolves(true);
    logger = { warn: stub(), info: stub() };
    registry = new ClientRegistry(
      {
        findAll,
        register,
        removeOwned,
        removeAndRemember,
        isRemoved: stub(),
        clearRemoval: stub(),
      },
      logger as unknown as NamespacedLogger,
    );
  });

  afterEach(() => {
    registry.stop();
    restore();
  });

  it(`should know no client before loading ${TestTypes.UNIT}`, () => {
    expect(registry.ownerOf(CLIENT)).to.equal(null);
  });

  it(`should know every client the database holds after loading ${TestTypes.EXTERNAL}`, async () => {
    findAll.resolves([row(CLIENT, 7), row(OTHER, 9)]);
    await registry.load();
    expect(registry.ownerOf(CLIENT)).to.equal(7);
    expect(registry.ownerOf(OTHER)).to.equal(9);
  });

  it(`should retry a failed load with backoff ${TestTypes.EXTERNAL}`, async () => {
    const clock = useFakeTimers();
    findAll
      .onFirstCall()
      .rejects(new Error('ECONNREFUSED'))
      .onSecondCall()
      .resolves([row(CLIENT, 7)]);
    await registry.start();
    expect(registry.ownerOf(CLIENT)).to.equal(null);
    await clock.tickAsync(2_000);
    expect(registry.ownerOf(CLIENT)).to.equal(7);
    clock.restore();
  });

  it(`should not retry after stopping ${TestTypes.EXTERNAL}`, async () => {
    const clock = useFakeTimers();
    findAll.rejects(new Error('ECONNREFUSED'));
    await registry.start();
    registry.stop();
    await clock.tickAsync(10_000);
    assert.calledOnce(findAll);
    clock.restore();
  });

  it(`should write the database before knowing the client ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7);
    assert.calledOnceWithExactly(register, CLIENT, 7, null, null);
    expect(registry.ownerOf(CLIENT)).to.equal(7);
  });

  it(`should move a client registered again from another account ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7);
    await registry.register(CLIENT, 9);
    expect(registry.ownerOf(CLIENT)).to.equal(9);
  });

  it(`should leave memory unchanged and throw unavailable when registering fails ${TestTypes.EXTERNAL}`, async () => {
    register.rejects(new Error('ECONNREFUSED'));
    await registry.register(CLIENT, 7).then(
      () => expect.fail('expected a rejection'),
      (err: unknown) => {
        expect(err).to.be.instanceOf(ClientError);
        expect((err as ClientError).statusCode).to.equal(503);
      },
    );
    expect(registry.ownerOf(CLIENT)).to.equal(null);
  });

  it(`should forget a client its owner unregisters ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7);
    await registry.unregister(CLIENT, 7);
    assert.calledOnceWithExactly(removeOwned, CLIENT, 7);
    expect(registry.ownerOf(CLIENT)).to.equal(null);
  });

  it(`should forget a client its owner removes on the web, remembering it ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7);
    expect(await registry.remove(CLIENT, 7)).to.equal(true);
    assert.calledOnceWithExactly(removeAndRemember, CLIENT, 7);
    assert.notCalled(removeOwned);
    expect(registry.ownerOf(CLIENT)).to.equal(null);
  });

  it(`should keep a client when another user unregisters it ${TestTypes.EXTERNAL}`, async () => {
    removeOwned.resolves(false);
    await registry.register(CLIENT, 7);
    expect(await registry.unregister(CLIENT, 9)).to.equal(false);
    expect(registry.ownerOf(CLIENT)).to.equal(7);
  });

  it(`should store the Redis password's hash with the registration ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7, 'ab12');
    assert.calledOnceWithExactly(register, CLIENT, 7, 'ab12', null);
  });

  it(`should store the client's version with the registration ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7, null, '1.3.0');
    assert.calledOnceWithExactly(register, CLIENT, 7, null, '1.3.0');
  });

  it(`should say when its owner removed the client ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7);
    expect(await registry.unregister(CLIENT, 7)).to.equal(true);
  });

  it(`should keep the client and throw unavailable when unregistering fails ${TestTypes.EXTERNAL}`, async () => {
    await registry.register(CLIENT, 7);
    removeOwned.rejects(new Error('ECONNREFUSED'));
    await registry.unregister(CLIENT, 7).then(
      () => expect.fail('expected a rejection'),
      (err: unknown) => expect(err).to.be.instanceOf(ClientError),
    );
    expect(registry.ownerOf(CLIENT)).to.equal(7);
  });
});
