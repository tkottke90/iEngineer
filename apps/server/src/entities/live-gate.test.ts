import { expect } from 'chai';
import { EventEmitter } from 'node:events';
import type { RequestHandler } from 'express';
import { Router } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { WebSocket } from 'ws';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, passUser } from '../../test/helpers/router-harness.js';
import { accessApp, ADMIN, JANE } from '../../test/helpers/session-access.js';
import { createRequireLive, LiveGate, notBound } from './live-gate.js';

/** A socket that records what it was sent and can be closed. */
function socket() {
  const ws = new EventEmitter() as EventEmitter & { send: SinonStub };
  ws.send = stub();
  return ws;
}

describe('LiveGate', () => {
  let liveCarOf: SinonStub;
  let playerCar: number | null;
  let unsubscribe: SinonStub;
  let subscriber: { on: SinonStub; subscribe: SinonStub };
  let logger: { warn: SinonStub };
  let gate: LiveGate;

  beforeEach(() => {
    liveCarOf = stub().resolves(3);
    playerCar = 3;
    unsubscribe = stub();
    subscriber = { on: stub(), subscribe: stub().resolves(1) };
    logger = { warn: stub() };
    gate = new LiveGate({
      config: accessApp().config as never,
      membership: { liveCarOf },
      playerCar: () => playerCar,
      channels: { unsubscribe },
      subscriber,
      keyPrefix: 'hub',
      logger: logger as unknown as NamespacedLogger,
    });
  });

  afterEach(() => restore());

  /** Delivers a Redis pub/sub message to the gate's listener. */
  async function deliver(channel: string, message: string) {
    const listener = subscriber.on.getCalls().find((c) => c.args[0] === 'message')!.args[1];
    listener(channel, message);
    await new Promise((r) => setImmediate(r));
  }

  describe('#canWatch', () => {
    it(`should let a member on the live player car watch ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await gate.canWatch(JANE)).to.equal(true);
      assert.calledOnceWithExactly(liveCarOf, 7);
    });

    it(`should refuse a member on another car ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(5);
      expect(await gate.canWatch(JANE)).to.equal(false);
    });

    it(`should refuse someone who is not a member ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);
      expect(await gate.canWatch(JANE)).to.equal(false);
    });

    it(`should refuse everyone but admins with no live player car ${TestTypes.ORCHESTRATION}`, async () => {
      playerCar = null;
      expect(await gate.canWatch(JANE)).to.equal(false);
      expect(await gate.canWatch(ADMIN)).to.equal(true);
    });

    it(`should let an admin watch without asking the membership ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await gate.canWatch(ADMIN)).to.equal(true);
      assert.notCalled(liveCarOf);
    });

    it(`should refuse without a user ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await gate.canWatch(undefined)).to.equal(false);
    });

    it(`should fail closed when Redis is down ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.rejects(new Error('ECONNREFUSED'));
      expect(await gate.canWatch(JANE)).to.equal(false);
      assert.calledOnce(logger.warn);
    });
  });

  describe('members leaving', () => {
    beforeEach(() => gate.start());

    it(`should listen on the session-members channel ${TestTypes.EXTERNAL}`, () => {
      assert.calledOnceWithExactly(subscriber.subscribe, 'hub:session-members:changed');
    });

    it(`should take a removed member's sockets off every live channel and say why ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      gate.track(JANE, ws as unknown as WebSocket);
      liveCarOf.resolves(null);

      await deliver(
        'hub:session-members:changed',
        JSON.stringify({ sessionKey: '12345:0', userId: 7 }),
      );

      expect(unsubscribe.args.map(([channel]) => channel)).to.deep.equal([
        'dashboard',
        'race',
        'events',
      ]);
      expect(ws.send.args.map(([m]) => JSON.parse(m as string).details.channel)).to.deep.equal([
        'dashboard',
        'race',
        'events',
      ]);
      expect(JSON.parse(ws.send.firstCall.args[0] as string)).to.deep.equal(notBound('dashboard'));
    });

    it(`should keep a removed member who may still watch ${TestTypes.ORCHESTRATION}`, async () => {
      gate.track(JANE, socket() as unknown as WebSocket);

      await deliver(
        'hub:session-members:changed',
        JSON.stringify({ sessionKey: '12345:0', userId: 7 }),
      );

      assert.notCalled(unsubscribe);
    });

    it(`should forget a socket once it closes ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      gate.track(JANE, ws as unknown as WebSocket);
      ws.emit('close');
      liveCarOf.resolves(null);

      await deliver(
        'hub:session-members:changed',
        JSON.stringify({ sessionKey: '12345:0', userId: 7 }),
      );

      assert.notCalled(ws.send);
    });

    it(`should ignore a malformed message ${TestTypes.ORCHESTRATION}`, async () => {
      await deliver('hub:session-members:changed', 'not json');
      assert.calledOnce(logger.warn);
    });

    it(`should ignore other channels ${TestTypes.ORCHESTRATION}`, async () => {
      gate.track(JANE, socket() as unknown as WebSocket);
      liveCarOf.resolves(null);

      await deliver('camera:ack', JSON.stringify({ userId: 7 }));

      assert.notCalled(unsubscribe);
    });
  });
});

describe('createRequireLive', () => {
  let canWatch: SinonStub;

  beforeEach(() => {
    canWatch = stub().resolves(true);
  });

  function router(requireUser: RequestHandler = asUser(JANE)): RequestHandler {
    const r = Router();
    r.get(
      '/race-state',
      requireUser,
      createRequireLive(() => ({ canWatch })),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    return r as unknown as RequestHandler;
  }

  it(`should let a caller who may watch through ${TestTypes.ORCHESTRATION}`, async () => {
    expect(await callRouter(router(), {}, 'GET', '/race-state')).to.deep.equal({
      status: 200,
      body: { ok: true },
    });
    assert.calledOnceWithMatch(canWatch, { id: 7 });
  });

  it(`should answer 404 to a caller who may not ${TestTypes.ORCHESTRATION}`, async () => {
    canWatch.resolves(false);
    expect(await callRouter(router(), {}, 'GET', '/race-state')).to.deep.equal({
      status: 404,
      body: { message: 'No live session' },
    });
  });

  it(`should ask about no user when nobody signed in ${TestTypes.ORCHESTRATION}`, async () => {
    canWatch.resolves(false);
    await callRouter(router(passUser), {}, 'GET', '/race-state');
    assert.calledOnceWithExactly(canWatch, undefined);
  });
});
