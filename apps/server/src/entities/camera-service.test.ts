import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers } from 'sinon';
import type { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  CameraService,
  parsePresence,
  validateRequest,
  type CameraServiceOptions,
} from './camera-service.js';

// Contract: ioredis 5.11.1. SCAN replies [nextCursor, keys] with the cursor as a string ('0' when the scan is done);
// MGET replies one string or null per key, in key order; PUBLISH replies the number of subscribers that received the
// message; SUBSCRIBE replies the subscription count; a subscriber emits ('message', channel, message).
// Camera protocol: Docs/Specs/contracts/camera.md (v1).

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const C1_KEY = 'iracing:client:presence:c1';
const C2_KEY = 'iracing:client:presence:c2';

function presence(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    v: 1,
    clientId: 'c1',
    platform: 'windows',
    cameraSupported: true,
    cameraEnabled: true,
    inCar: false,
    iracingConnected: true,
    ts: NOW - 500,
    ...overrides,
  });
}

const SESSION = {
  active: true,
  ts: NOW - 1000,
  drivers: [
    {
      car_idx: 1,
      user_name: 'Jane Racer',
      car_number: '007',
      team_name: 'Kottke Motorsport',
      car_class_id: 4029,
      car_class_short_name: 'GT3',
      car_screen_name: 'Porsche 911 GT3 R (992)',
      is_spectator: false,
      is_pace_car: false,
    },
  ],
  camera_groups: [
    { group_num: 9, group_name: 'TV1' },
    { group_num: 11, group_name: 'Cockpit' },
  ],
} as unknown as SessionEvent;

const VALID_REQUEST = { carNumber: '007', group: 9 };
/** Both test clients are in the caller's car unless a test says otherwise. */
const ALL = ['c1', 'c2'];

/** A command connection (SCAN/MGET/PUBLISH) over a key store, and a subscriber connection. */
function createRedis(store: Record<string, string> = {}) {
  const cmd = {
    scan: stub().callsFake(async () => ['0', Object.keys(store)]),
    mget: stub().callsFake(async (...keys: string[]) => keys.map((key) => store[key] ?? null)),
    publish: stub().resolves(1),
  };
  const sub = { subscribe: stub().resolves(1), on: stub() };
  sub.on.returns(sub);

  return { store, cmd, sub };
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

function createService(redis: FakeRedis, opts: CameraServiceOptions = {}) {
  return new CameraService(
    redis.cmd as unknown as Redis,
    redis.sub as unknown as Redis,
    createLogger(),
    {
      presencePollMs: 60_000,
      ...opts,
    },
  );
}

async function startService(redis: FakeRedis, opts: CameraServiceOptions = {}) {
  const service = createService(redis, opts);
  await service.start();
  return service;
}

/** Delivers a message the way the ioredis subscriber does: through the listener `start` registered. */
function deliver(redis: FakeRedis, channel: string, message: string) {
  const listener = redis.sub.on.getCalls().find((call) => call.args[0] === 'message')?.args[1] as (
    channel: string,
    message: string,
  ) => void;
  listener(channel, message);
}

function publishedCommand(redis: FakeRedis) {
  return JSON.parse(redis.cmd.publish.firstCall.args[1] as string);
}

function ackFor(redis: FakeRedis, overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    v: 1,
    id: publishedCommand(redis).id,
    status: 'applied',
    clientId: 'c1',
    ts: NOW + 40,
    ...overrides,
  });
}

describe('validateRequest', () => {
  it(`should accept the request and default the camera to 0 when no session info is known ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '12', group: 1 }, null)).to.deep.equal({
      ok: true,
      value: { carNumber: '12', group: 1, camera: 0 },
    });
  });

  it(`should keep leading zeros when the car number has them ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '007', group: 9 }, null)).to.deep.equal({
      ok: true,
      value: { carNumber: '007', group: 9, camera: 0 },
    });
  });

  it(`should accept the given camera when it is in range ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '7', group: 9, camera: 3 }, null)).to.deep.equal({
      ok: true,
      value: { carNumber: '7', group: 9, camera: 3 },
    });
  });

  it(`should accept a numeric car number as its digits ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: 12, group: 1 }, null)).to.deep.equal({
      ok: true,
      value: { carNumber: '12', group: 1, camera: 0 },
    });
  });

  it(`should accept the upper bounds when group and camera are 65535 ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1', group: 65535, camera: 65535 }, null)).to.deep.equal({
      ok: true,
      value: { carNumber: '1', group: 65535, camera: 65535 },
    });
  });

  it(`should reject the car number when it has four digits ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1234', group: 1 }, null)).to.deep.equal({
      ok: false,
      reason: 'carNumber must be 1–3 digits',
    });
  });

  it(`should reject the car number when it contains a letter ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '7a', group: 1 }, null)).to.deep.equal({
      ok: false,
      reason: 'carNumber must be 1–3 digits',
    });
  });

  it(`should reject the car number when it is missing ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ group: 1 }, null)).to.deep.equal({
      ok: false,
      reason: 'carNumber must be 1–3 digits',
    });
  });

  it(`should reject the request when it is null ${TestTypes.UNIT}`, () => {
    expect(validateRequest(null, null)).to.deep.equal({
      ok: false,
      reason: 'carNumber must be 1–3 digits',
    });
  });

  it(`should reject the group when it is 0 ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1', group: 0 }, null)).to.deep.equal({
      ok: false,
      reason: 'group out of range',
    });
  });

  it(`should reject the group when it is 65536 ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1', group: 65536 }, null)).to.deep.equal({
      ok: false,
      reason: 'group out of range',
    });
  });

  it(`should reject the group when it is not an integer ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1', group: 1.5 }, null)).to.deep.equal({
      ok: false,
      reason: 'group out of range',
    });
  });

  it(`should reject the group when it is missing ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1' }, null)).to.deep.equal({
      ok: false,
      reason: 'group out of range',
    });
  });

  it(`should reject the camera when it is negative ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1', group: 1, camera: -1 }, null)).to.deep.equal({
      ok: false,
      reason: 'camera out of range',
    });
  });

  it(`should reject the camera when it is 65536 ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '1', group: 1, camera: 65536 }, null)).to.deep.equal({
      ok: false,
      reason: 'camera out of range',
    });
  });

  it(`should accept the request when the car and group are in the session ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '007', group: 11 }, SESSION)).to.deep.equal({
      ok: true,
      value: { carNumber: '007', group: 11, camera: 0 },
    });
  });

  it(`should reject the car when the session has no driver with that number ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '7', group: 9 }, SESSION)).to.deep.equal({
      ok: false,
      reason: 'car #7 is not in this session',
    });
  });

  it(`should reject the group when the session has no camera group with that number ${TestTypes.UNIT}`, () => {
    expect(validateRequest({ carNumber: '007', group: 3 }, SESSION)).to.deep.equal({
      ok: false,
      reason: 'camera group 3 is not in this session',
    });
  });

  it(`should reject every car when the session's driver list is empty ${TestTypes.UNIT}`, () => {
    const session = { ...SESSION, drivers: [] } as unknown as SessionEvent;

    expect(validateRequest({ carNumber: '007', group: 9 }, session)).to.deep.equal({
      ok: false,
      reason: 'car #007 is not in this session',
    });
  });

  it(`should skip the car check when the session's drivers are not an array ${TestTypes.UNIT}`, () => {
    const session = { ...SESSION, drivers: { car_number: '007' } } as unknown as SessionEvent;

    expect(validateRequest({ carNumber: '42', group: 9 }, session)).to.deep.equal({
      ok: true,
      value: { carNumber: '42', group: 9, camera: 0 },
    });
  });

  it(`should skip the group check when the session's camera groups are not an array ${TestTypes.UNIT}`, () => {
    const session = { ...SESSION, camera_groups: 'TV1' } as unknown as SessionEvent;

    expect(validateRequest({ carNumber: '007', group: 42 }, session)).to.deep.equal({
      ok: true,
      value: { carNumber: '007', group: 42, camera: 0 },
    });
  });

  it(`should not throw when the session's driver list holds a null entry ${TestTypes.UNIT}`, () => {
    const session = {
      ...SESSION,
      drivers: [null, ...(SESSION.drivers as unknown[])],
    } as unknown as SessionEvent;

    expect(validateRequest({ carNumber: '007', group: 9 }, session)).to.deep.equal({
      ok: true,
      value: { carNumber: '007', group: 9, camera: 0 },
    });
  });
});

describe('parsePresence', () => {
  it(`should return the presence when it is a v1 presence ${TestTypes.UNIT}`, () => {
    expect(parsePresence(presence())).to.deep.equal(JSON.parse(presence()));
  });

  it(`should return null when the protocol version is not 1 ${TestTypes.UNIT}`, () => {
    expect(parsePresence(presence({ v: 2 }))).to.equal(null);
  });

  it(`should return null when the clientId is not a string ${TestTypes.UNIT}`, () => {
    expect(parsePresence(presence({ clientId: 42 }))).to.equal(null);
  });

  it(`should return null when the value is not JSON ${TestTypes.UNIT}`, () => {
    expect(parsePresence('nope')).to.equal(null);
  });

  it(`should return null when the value is JSON null ${TestTypes.UNIT}`, () => {
    expect(parsePresence('null')).to.equal(null);
  });

  it(`should return null when the key is missing ${TestTypes.UNIT}`, () => {
    expect(parsePresence(null)).to.equal(null);
  });

  it(`should return null when the value is empty ${TestTypes.UNIT}`, () => {
    expect(parsePresence('')).to.equal(null);
  });
});

describe('CameraService', () => {
  let clock: SinonFakeTimers;

  beforeEach(() => {
    clock = useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    restore();
  });

  describe('#start', () => {
    it(`should subscribe to camera:ack ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();

      await startService(redis);

      assert.calledOnceWithExactly(redis.sub.subscribe, 'camera:ack');
    });

    it(`should load the connected clients before resolving ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });

      const service = await startService(redis);

      expect(service.getPresences()).to.deep.equal([JSON.parse(presence())]);
    });

    it(`should resolve with no clients when the first presence scan fails ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      redis.cmd.scan.rejects(new Error('ECONNREFUSED 127.0.0.1:6379'));

      const service = await startService(redis);

      expect(service.getPresences()).to.deep.equal([]);
    });

    it(`should reject when subscribing fails ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();
      const failure = new Error('Connection is closed.');
      redis.sub.subscribe.rejects(failure);

      const result = await createService(redis)
        .start()
        .catch((err: unknown) => err);

      expect(result).to.equal(failure);
    });

    it(`should poll presence every second when no poll interval is given ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();
      const service = new CameraService(
        redis.cmd as unknown as Redis,
        redis.sub as unknown as Redis,
        createLogger(),
      );
      await service.start();

      await clock.tickAsync(1000);

      assert.calledTwice(redis.cmd.scan);
    });

    it(`should poll presence every second when the poll interval is passed as undefined ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();
      await startService(redis, { presencePollMs: undefined });

      await clock.tickAsync(1000);

      assert.calledTwice(redis.cmd.scan);
    });

    it(`should pick up a client that connects after start on the next poll ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();
      const service = await startService(redis, { presencePollMs: 1000 });
      redis.store[C1_KEY] = presence();

      await clock.tickAsync(1000);

      expect(service.getPresences().map((p) => p.clientId)).to.deep.equal(['c1']);
    });

    it(`should ignore an ack-shaped message on another channel ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const service = await startService(redis);

      const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
      await clock.tickAsync(0);
      deliver(redis, 'camera:command', ackFor(redis));
      await clock.tickAsync(2000);

      expect((await result).outcome).to.equal('timeout');
    });
  });

  describe('#stop', () => {
    it(`should resolve a command still waiting for its ack as timeout without waiting out the 2 s ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const service = await startService(redis);

      const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
      await clock.tickAsync(0);
      service.stop();

      expect(await result).to.include({ outcome: 'timeout', at: NOW });
    });

    it(`should stop polling presence ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();
      const service = await startService(redis, { presencePollMs: 1000 });

      service.stop();
      await clock.tickAsync(5000);

      assert.calledOnce(redis.cmd.scan);
    });
  });

  describe('#refreshPresence', () => {
    it(`should scan the presence prefix with MATCH and COUNT 100 from cursor 0 ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();

      await createService(redis).refreshPresence();

      assert.calledOnceWithExactly(
        redis.cmd.scan,
        '0',
        'MATCH',
        'iracing:client:presence:*',
        'COUNT',
        100,
      );
    });

    it(`should follow the cursor until SCAN returns 0 and read every key it found ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
      redis.cmd.scan.onFirstCall().resolves(['17', [C1_KEY]]);
      redis.cmd.scan.onSecondCall().resolves(['0', [C2_KEY]]);

      const presences = await createService(redis).refreshPresence();

      expect(redis.cmd.scan.secondCall.args[0]).to.equal('17');
      assert.calledOnceWithExactly(redis.cmd.mget, C1_KEY, C2_KEY);
      expect(presences.map((p) => p.clientId)).to.deep.equal(['c1', 'c2']);
    });

    it(`should not call MGET when no presence key exists ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();

      const presences = await createService(redis).refreshPresence();

      assert.notCalled(redis.cmd.mget);
      expect(presences).to.deep.equal([]);
    });

    it(`should drop a key that expired between SCAN and MGET ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      redis.cmd.scan.resolves(['0', [C1_KEY, C2_KEY]]);

      const presences = await createService(redis).refreshPresence();

      expect(presences.map((p) => p.clientId)).to.deep.equal(['c1']);
    });

    it(`should ignore a presence with the wrong protocol version ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({
        [C1_KEY]: presence(),
        [C2_KEY]: presence({ clientId: 'c2', v: 2 }),
      });

      const presences = await createService(redis).refreshPresence();

      expect(presences.map((p) => p.clientId)).to.deep.equal(['c1']);
    });

    it(`should ignore a presence that is not JSON ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: '{"v":1,"clientId":' });

      const presences = await createService(redis).refreshPresence();

      expect(presences.map((p) => p.clientId)).to.deep.equal(['c1']);
    });

    it(`should list the clients sorted by id whatever order SCAN returns them in ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C2_KEY]: presence({ clientId: 'c2' }), [C1_KEY]: presence() });

      const presences = await createService(redis).refreshPresence();

      expect(presences.map((p) => p.clientId)).to.deep.equal(['c1', 'c2']);
    });

    it(`should reject with the Redis error when SCAN fails ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();
      const failure = new Error('ECONNREFUSED 127.0.0.1:6379');
      redis.cmd.scan.rejects(failure);

      const result = await createService(redis)
        .refreshPresence()
        .catch((err: unknown) => err);

      expect(result).to.equal(failure);
    });

    it(`should report the clients it found as seen, at the poll's time ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const onSeen = stub();

      await createService(redis, { onSeen }).refreshPresence();

      assert.calledOnceWithExactly(onSeen, ['c1'], NOW);
    });

    it(`should report nothing as seen when no client is present ${TestTypes.EXTERNAL}`, async () => {
      const onSeen = stub();

      await createService(createRedis(), { onSeen }).refreshPresence();

      assert.notCalled(onSeen);
    });

    it(`should keep its presences when recording a sighting throws ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const onSeen = stub().throws(new Error('boom'));

      const presences = await createService(redis, { onSeen }).refreshPresence();

      expect(presences.map((p) => p.clientId)).to.deep.equal(['c1']);
    });

    it(`should call onChange when a client connects ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const onChange = stub();

      await createService(redis, { onChange }).refreshPresence();

      assert.calledOnce(onChange);
    });

    it(`should not call onChange when only the heartbeat timestamp changed ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const onChange = stub();
      const service = createService(redis, { onChange });
      await service.refreshPresence();
      redis.store[C1_KEY] = presence({ ts: NOW + 2000 });

      await service.refreshPresence();

      assert.calledOnce(onChange);
    });

    it(`should call onChange when a client's state changes ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const onChange = stub();
      const service = createService(redis, { onChange });
      await service.refreshPresence();
      redis.store[C1_KEY] = presence({ inCar: true });

      await service.refreshPresence();

      assert.calledTwice(onChange);
    });

    it(`should call onChange when a client's key expires ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const onChange = stub();
      const service = createService(redis, { onChange });
      await service.refreshPresence();
      delete redis.store[C1_KEY];

      await service.refreshPresence();

      assert.calledTwice(onChange);
    });

    it(`should not call onChange when no client was or is connected ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis();
      const onChange = stub();

      await createService(redis, { onChange }).refreshPresence();

      assert.notCalled(onChange);
    });
  });

  describe('#lastCommandOf', () => {
    it(`should return null before any command was requested ${TestTypes.EXTERNAL}`, () => {
      expect(createService(createRedis()).lastCommandOf(ALL)).to.equal(null);
    });

    it(`should report the command as pending while its ack is awaited ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const service = await startService(redis);

      void service.switchCamera(VALID_REQUEST, ALL, SESSION);
      await clock.tickAsync(0);

      expect(service.lastCommandOf(['c1'])).to.deep.equal({
        id: publishedCommand(redis).id,
        outcome: 'timeout',
        reason: 'pending',
        targetClientId: 'c1',
        carNumber: '007',
        group: 9,
        camera: 0,
        at: NOW,
      });
      service.stop();
    });

    it(`should return the result of the last finished command to a client ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const service = await startService(redis);

      const result = await service.switchCamera(
        { carNumber: '7', group: 9, targetClientId: 'c1' },
        ALL,
        SESSION,
      );

      expect(service.lastCommandOf(['c1'])).to.deep.equal(result);
    });

    it(`should not show one car's command to another car ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence() });
      const service = await startService(redis);

      await service.switchCamera({ carNumber: '7', group: 9, targetClientId: 'c1' }, ALL, SESSION);

      expect(service.lastCommandOf(['c2'])).to.equal(null);
    });

    it(`should return the newest command among the clients ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
      const service = await startService(redis);
      await service.switchCamera({ carNumber: '7', group: 9, targetClientId: 'c1' }, ALL, SESSION);
      await clock.tickAsync(10);

      const second = await service.switchCamera(
        { carNumber: '7', group: 9, targetClientId: 'c2' },
        ALL,
        SESSION,
      );

      expect(service.lastCommandOf(ALL)).to.deep.equal(second);
    });

    it(`should keep a request that names no client off every panel ${TestTypes.EXTERNAL}`, async () => {
      const service = await startService(createRedis({ [C1_KEY]: presence() }));

      await service.switchCamera({ carNumber: '7a', group: 9 }, ALL, SESSION);

      expect(service.lastCommandOf(ALL)).to.equal(null);
    });
  });

  describe('#switchCamera in a car', () => {
    it(`should refuse a target outside the caller's car without publishing ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
      const service = await startService(redis);

      const result = await service.switchCamera(
        { ...VALID_REQUEST, targetClientId: 'c2' },
        ['c1'],
        SESSION,
      );

      expect(result).to.include({ outcome: 'invalid', reason: 'Not a client in your car' });
      assert.notCalled(redis.cmd.publish);
    });

    it(`should not show a refused target's request on that client's panel ${TestTypes.EXTERNAL}`, async () => {
      const service = await startService(createRedis({ [C2_KEY]: presence({ clientId: 'c2' }) }));

      await service.switchCamera({ ...VALID_REQUEST, targetClientId: 'c2' }, ['c1'], SESSION);

      expect(service.lastCommandOf(['c2'])).to.equal(null);
    });

    it(`should pick the one client in the car though others are connected ${TestTypes.EXTERNAL}`, async () => {
      const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
      const service = await startService(redis);

      void service.switchCamera(VALID_REQUEST, ['c2'], SESSION);
      await clock.tickAsync(0);

      expect(publishedCommand(redis).targetClientId).to.equal('c2');
      service.stop();
    });

    it(`should answer not_connected when no client in the car is connected ${TestTypes.EXTERNAL}`, async () => {
      const service = await startService(createRedis({ [C1_KEY]: presence() }));

      const result = await service.switchCamera(VALID_REQUEST, [], SESSION);

      expect(result).to.include({
        outcome: 'not_connected',
        reason: 'No racing client in your car is connected',
      });
    });
  });

  describe('#switchCamera', () => {
    describe('the published command', () => {
      it(`should publish a v1 switch_num command addressed to the only connected client ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        void service.switchCamera({ carNumber: '007', group: 9, camera: 2 }, ALL, SESSION);
        await clock.tickAsync(0);

        assert.calledOnceWithMatch(redis.cmd.publish, 'camera:command');
        expect(publishedCommand(redis)).to.deep.equal({
          v: 1,
          id: publishedCommand(redis).id,
          targetClientId: 'c1',
          issuedAt: NOW,
          action: 'switch_num',
          carNumber: '007',
          group: 9,
          camera: 2,
        });
        service.stop();
      });

      it(`should give the command a UUID id ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        void service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);

        expect(publishedCommand(redis).id).to.match(UUID_PATTERN);
        service.stop();
      });

      it(`should address the command to the requested client when several are connected ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
        const service = await startService(redis);

        void service.switchCamera({ ...VALID_REQUEST, targetClientId: 'c2' }, ALL, SESSION);
        await clock.tickAsync(0);

        expect(publishedCommand(redis).targetClientId).to.equal('c2');
        service.stop();
      });

      it(`should check presence again rather than trust the last poll ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);
        delete redis.store[C1_KEY];

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result.outcome).to.equal('not_connected');
      });
    });

    describe('outcomes', () => {
      it(`should not send a follow target to a client that cannot take it ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = await service.switchCamera({ follow: 'incident', group: 9 }, ALL, SESSION);

        expect(result).to.include({ outcome: 'unsupported', follow: 'incident' });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should publish a follow command with no car ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence({ followSupported: true }) });
        const service = await startService(redis);

        void service.switchCamera({ follow: 'exciting', group: 9 }, ALL, SESSION);
        await clock.tickAsync(0);

        const sent = JSON.parse(redis.cmd.publish.firstCall.args[1] as string);
        expect(sent).to.include({ action: 'follow', follow: 'exciting', group: 9 });
        expect(sent).to.not.have.property('carNumber');
      });

      it(`should resolve invalid with the reason and publish nothing when validation fails ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = await service.switchCamera({ carNumber: '7a', group: 9 }, ALL, SESSION);

        expect(result).to.deep.equal({
          id: null,
          outcome: 'invalid',
          reason: 'carNumber must be 1–3 digits',
          targetClientId: null,
          carNumber: '7a',
          group: 9,
          camera: 0,
          at: NOW,
        });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve invalid when the car is not in the current session ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = await service.switchCamera({ carNumber: '7', group: 9 }, ALL, SESSION);

        expect(result).to.include({ outcome: 'invalid', reason: 'car #7 is not in this session' });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve invalid and publish nothing when several clients are connected and no target is given ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
        const service = await startService(redis);

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result).to.include({
          id: null,
          outcome: 'invalid',
          reason: 'targetClientId is required when several clients are connected',
          targetClientId: null,
        });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve not_connected and publish nothing when no client has a presence key ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis();
        const service = await startService(redis);

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result).to.include({
          id: null,
          outcome: 'not_connected',
          reason: 'No racing client in your car is connected',
        });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve not_connected and publish nothing when the requested client is not connected ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = await service.switchCamera(
          { ...VALID_REQUEST, targetClientId: 'nobody' },
          [...ALL, 'nobody'],
          SESSION,
        );

        expect(result).to.include({
          id: null,
          outcome: 'not_connected',
          reason: 'Client nobody is not connected',
          targetClientId: 'nobody',
        });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve not_connected and publish nothing when Redis cannot be reached ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);
        redis.cmd.scan.rejects(new Error('ECONNREFUSED 127.0.0.1:6379'));

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result).to.include({
          outcome: 'not_connected',
          reason: 'Redis unavailable: Error: ECONNREFUSED 127.0.0.1:6379',
        });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve unsupported and publish nothing when the client cannot switch cameras ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({
          [C1_KEY]: presence({ cameraSupported: false, platform: 'macos' }),
        });
        const service = await startService(redis);

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result).to.include({
          id: null,
          outcome: 'unsupported',
          reason: 'Camera control is not supported on macos',
          targetClientId: 'c1',
        });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve disabled and publish nothing when the client has not turned camera control on ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence({ cameraEnabled: false }) });
        const service = await startService(redis);

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result).to.include({
          id: null,
          outcome: 'disabled',
          reason: 'Camera control is turned off on this client',
          targetClientId: 'c1',
        });
        assert.notCalled(redis.cmd.publish);
      });

      it(`should resolve not_delivered when PUBLISH reaches no subscriber ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        redis.cmd.publish.resolves(0);
        const service = await startService(redis);

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result).to.include({
          id: publishedCommand(redis).id,
          outcome: 'not_delivered',
          reason: 'No client is subscribed to camera:command',
        });
      });

      it(`should resolve not_delivered when PUBLISH fails ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        redis.cmd.publish.rejects(new Error('Connection is closed.'));
        const service = await startService(redis);

        const result = await service.switchCamera(VALID_REQUEST, ALL, SESSION);

        expect(result).to.include({
          outcome: 'not_delivered',
          reason: 'Publish failed: Error: Connection is closed.',
        });
      });

      it(`should resolve timeout when no ack arrives within 2 s ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(2000);

        expect(await result).to.deep.equal({
          id: publishedCommand(redis).id,
          outcome: 'timeout',
          reason: 'No acknowledgement within 2000 ms',
          targetClientId: 'c1',
          carNumber: '007',
          group: 9,
          camera: 0,
          at: NOW + 2000,
        });
      });

      it(`should wait the default 2 s for an ack when the timeout is passed as undefined ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis, { ackTimeoutMs: undefined });

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(1999);
        deliver(redis, 'camera:ack', ackFor(redis));

        expect((await result).outcome).to.equal('applied');
      });

      it(`should resolve from the ack when it arrives just before the 2 s timeout ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(1999);
        deliver(redis, 'camera:ack', ackFor(redis));

        expect((await result).outcome).to.equal('applied');
      });

      it(`should resolve applied with no reason when the target acks applied ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(redis, 'camera:ack', ackFor(redis));

        expect(await result).to.deep.equal({
          id: publishedCommand(redis).id,
          outcome: 'applied',
          reason: null,
          targetClientId: 'c1',
          carNumber: '007',
          group: 9,
          camera: 0,
          at: NOW,
        });
      });

      it(`should resolve rejected with the client's reason when the target refuses for another reason ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(
          redis,
          'camera:ack',
          ackFor(redis, { status: 'rejected', reason: 'iRacing is not connected' }),
        );

        expect(await result).to.include({
          outcome: 'rejected',
          reason: 'iRacing is not connected',
        });
      });

      it(`should resolve disabled when the target refuses with reason disabled ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(redis, 'camera:ack', ackFor(redis, { status: 'rejected', reason: 'disabled' }));

        expect(await result).to.include({ outcome: 'disabled', reason: 'disabled' });
      });

      it(`should resolve driving when the target refuses with reason driving ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(redis, 'camera:ack', ackFor(redis, { status: 'rejected', reason: 'driving' }));

        expect(await result).to.include({ outcome: 'driving', reason: 'driving' });
      });

      it(`should resolve error with the OS error when the target's broadcast failed ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(
          redis,
          'camera:ack',
          ackFor(redis, { status: 'error', reason: 'SendNotifyMessage failed (5)' }),
        );

        expect(await result).to.include({
          outcome: 'error',
          reason: 'SendNotifyMessage failed (5)',
        });
      });

      it(`should resolve unsupported when the target acks unsupported ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(redis, 'camera:ack', ackFor(redis, { status: 'unsupported' }));

        expect(await result).to.include({ outcome: 'unsupported', reason: null });
      });

      it(`should call onChange once the outcome is known ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis();
        const onChange = stub();
        const service = await startService(redis, { onChange });

        await service.switchCamera(
          { carNumber: '7a', group: 9, targetClientId: 'c1' },
          ALL,
          SESSION,
        );

        assert.calledOnce(onChange);
      });
    });

    describe('acks', () => {
      it(`should ignore an ack for its command from a client it was not sent to ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
        const service = await startService(redis);

        const result = service.switchCamera(
          { ...VALID_REQUEST, targetClientId: 'c1' },
          ALL,
          SESSION,
        );
        await clock.tickAsync(0);
        deliver(redis, 'camera:ack', ackFor(redis, { clientId: 'c2' }));
        await clock.tickAsync(2000);

        expect((await result).outcome).to.equal('timeout');
      });

      it(`should still accept the target's ack after ignoring another client's ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence(), [C2_KEY]: presence({ clientId: 'c2' }) });
        const service = await startService(redis);

        const result = service.switchCamera(
          { ...VALID_REQUEST, targetClientId: 'c1' },
          ALL,
          SESSION,
        );
        await clock.tickAsync(0);
        deliver(
          redis,
          'camera:ack',
          ackFor(redis, { clientId: 'c2', status: 'error', reason: 'not me' }),
        );
        deliver(redis, 'camera:ack', ackFor(redis));

        expect(await result).to.include({ outcome: 'applied', targetClientId: 'c1' });
      });

      it(`should ignore an ack for another command id ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(redis, 'camera:ack', ackFor(redis, { id: 'd3b07384-d9a0-4c9b-8d4f-1f2e3a4b5c6d' }));
        await clock.tickAsync(2000);

        expect((await result).outcome).to.equal('timeout');
      });

      it(`should ignore the empty-id ack a client sends for an unreadable command ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(0);
        deliver(
          redis,
          'camera:ack',
          ackFor(redis, { id: '', status: 'rejected', reason: 'bad shape' }),
        );
        await clock.tickAsync(2000);

        expect((await result).outcome).to.equal('timeout');
      });

      it(`should ignore an ack that is not JSON ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        await startService(redis);

        expect(() => deliver(redis, 'camera:ack', '{"v":1,"id":')).to.not.throw();
      });

      it(`should ignore an ack that is JSON null ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        await startService(redis);

        expect(() => deliver(redis, 'camera:ack', 'null')).to.not.throw();
      });

      it(`should keep the timeout outcome when the ack arrives after the 2 s ${TestTypes.EXTERNAL}`, async () => {
        const redis = createRedis({ [C1_KEY]: presence() });
        const service = await startService(redis);

        const result = service.switchCamera(VALID_REQUEST, ALL, SESSION);
        await clock.tickAsync(2000);
        await result;
        deliver(redis, 'camera:ack', ackFor(redis));

        expect(service.lastCommandOf(ALL)).to.include({ outcome: 'timeout' });
      });
    });
  });
});

describe('CameraService#setUi', () => {
  const request = { targetClientId: 'c1', visible: false };
  const ready = () => createRedis({ [C1_KEY]: presence({ uiVisible: true }) });

  it(`should publish hide_ui with no car and take the ack's outcome ${TestTypes.UNIT}`, async () => {
    const redis = ready();
    const service = await startService(redis);
    redis.cmd.publish.callsFake(async () => {
      queueMicrotask(() => deliver(redis, 'camera:ack', ackFor(redis)));
      return 1;
    });
    expect(await service.setUi(request, ALL)).to.deep.equal({ outcome: 'applied', reason: null });
    const command = publishedCommand(redis);
    expect(command).to.include({ action: 'hide_ui', targetClientId: 'c1' });
    expect(command).to.not.have.any.keys('carNumber', 'group', 'camera');
    expect(service.lastCommandOf(ALL)).to.equal(null);
    service.stop();
  });

  it(`should publish nothing to a client that does not report its interface ${TestTypes.UNIT}`, async () => {
    const redis = createRedis({ [C1_KEY]: presence() });
    const service = createService(redis);
    expect((await service.setUi(request, ALL)).outcome).to.equal('rejected');
    assert.notCalled(redis.cmd.publish);
  });

  it(`should refuse a client outside the caller's car and a bad request ${TestTypes.UNIT}`, async () => {
    const redis = ready();
    const service = createService(redis);
    expect((await service.setUi(request, ['c2'])).outcome).to.equal('invalid');
    expect((await service.setUi({ targetClientId: 'c1' }, ALL)).outcome).to.equal('invalid');
    assert.notCalled(redis.cmd.publish);
  });
});
