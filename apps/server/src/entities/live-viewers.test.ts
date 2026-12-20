import { expect } from 'chai';
import { EventEmitter } from 'node:events';
import { assert, restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import { WebSocket } from 'ws';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { accessApp, ADMIN, JANE } from '../../test/helpers/session-access.js';
import { LiveViewers } from './live-viewers.js';

const KEY = '77:0';
const NEXT_KEY = '78:0';
const GRACE_MS = 5_000;

/** A socket that records what it was sent and can be closed. */
function socket() {
  const ws = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN as number,
    send: stub(),
  });
  return ws as typeof ws & WebSocket;
}

/** The messages a socket was sent, decoded. */
const sent = (ws: { send: SinonStub }) =>
  ws.send.args.map(
    ([raw]) => JSON.parse(raw as string) as { type: string; details?: Record<string, unknown> },
  );

/** The one live session these tests run, and its player car. */
interface Live {
  sessionKey: string;
  playerCar: number | null;
}

describe('LiveViewers', () => {
  let live: Live | null;
  /** The user's car in the live session (-1 unknown, null not bound), as its members hash holds it. */
  let liveCarOf: SinonStub;
  let hasCar: SinonStub;
  let subscribe: SinonStub;
  let unsubscribe: SinonStub;
  let subscriber: { on: SinonStub; subscribe: SinonStub };
  let snapshot: SinonStub;
  let logger: { warn: SinonStub };
  let viewers: LiveViewers;
  /** The user's Live schedules (L7). */
  let schedulesOf: SinonStub;

  beforeEach(() => {
    schedulesOf = stub().resolves([]);
    live = { sessionKey: KEY, playerCar: 3 };
    liveCarOf = stub().resolves(3);
    hasCar = stub().returns(true);
    subscribe = stub();
    unsubscribe = stub();
    subscriber = { on: stub(), subscribe: stub().resolves(1) };
    snapshot = stub().callsFake(async (feed: string) => ({ feed }));
    logger = { warn: stub() };
    viewers = new LiveViewers({
      config: accessApp().config as never,
      membership: {
        liveViewOf: async (userId: number) => {
          const car = (await liveCarOf(userId)) as number | null;
          if (!live || car === null) return null;
          return { sessionKey: live.sessionKey, carIdx: car < 0 ? null : car };
        },
      },
      isLive: (sessionKey) => sessionKey === live?.sessionKey,
      playerCar: (sessionKey) => (sessionKey === live?.sessionKey ? live.playerCar : null),
      hasCar: (_sessionKey, carIdx) => hasCar(carIdx),
      channels: { subscribe, unsubscribe },
      subscriber,
      keyPrefix: 'hub',
      snapshot,
      logger: logger as unknown as NamespacedLogger,
      graceMs: GRACE_MS,
      liveSchedules: async (userId) => schedulesOf(userId),
      sessionOfBase: (base) =>
        base === '77' && live ? live.sessionKey : base === '78' ? NEXT_KEY : null,
    });
  });

  afterEach(() => {
    viewers.stop();
    restore();
  });

  describe('#join', () => {
    it(`should put a member in their car's room ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();

      expect(await viewers.join(JANE, ws, 'dashboard')).to.deep.equal({
        sessionKey: KEY,
        carIdx: 3,
      });
      assert.calledOnceWithExactly(subscribe, 'dashboard:77:0:3', ws);
    });

    it(`should tell a new socket its view ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();

      await viewers.join(JANE, ws, 'dashboard');

      expect(sent(ws)).to.deep.equal([
        {
          type: 'live:scope',
          details: {
            scope: { sessionKey: KEY, carIdx: 3, isAdmin: false },
            schedules: [],
            scheduleId: null,
          },
        },
      ]);
    });

    it(`should tell a new parked socket it has no view ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);
      const ws = socket();

      await viewers.join(JANE, ws, 'dashboard');

      expect(sent(ws)).to.deep.equal([
        { type: 'live:scope', details: { scope: null, schedules: [], scheduleId: null } },
      ]);
    });

    it(`should tell a socket its view only once, on its first feed ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');

      await viewers.join(JANE, ws, 'race');

      assert.calledOnce(ws.send);
    });

    it(`should give a member whose car is unknown the field view ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(-1);
      const ws = socket();

      expect(await viewers.join(JANE, ws, 'race')).to.deep.equal({ sessionKey: KEY, carIdx: null });
      assert.calledOnceWithExactly(subscribe, 'race:77:0:field', ws);
    });

    it(`should give an admin their own car in their live session ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(5);

      expect(await viewers.join(ADMIN, socket(), 'dashboard')).to.deep.equal({
        sessionKey: KEY,
        carIdx: 5,
      });
    });

    it(`should give an admin whose car is unknown the player car ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(-1);

      expect(await viewers.join(ADMIN, socket(), 'dashboard')).to.deep.equal({
        sessionKey: KEY,
        carIdx: 3,
      });
    });

    it(`should park an admin who is not bound to a live session ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);

      expect(await viewers.join(ADMIN, socket(), 'dashboard')).to.equal(null);
    });

    it(`should park someone who is not a member ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);

      expect(await viewers.join(JANE, socket(), 'dashboard')).to.equal(null);
      assert.notCalled(subscribe);
    });

    it(`should park everyone with no live session ${TestTypes.ORCHESTRATION}`, async () => {
      live = null;

      expect(await viewers.join(ADMIN, socket(), 'dashboard')).to.equal(null);
    });

    it(`should fail closed and log when Redis cannot answer ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.rejects(new Error('ECONNREFUSED'));

      expect(await viewers.join(JANE, socket(), 'dashboard')).to.equal(null);
      assert.calledOnce(logger.warn);
    });

    it(`should reuse the socket's view for its next feed ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');

      await viewers.join(JANE, ws, 'race');

      assert.calledOnce(liveCarOf);
      assert.calledWithExactly(subscribe, 'race:77:0:3', ws);
    });

    it(`should put the Data Explorer's live feed in the session's room ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();

      await viewers.join(JANE, ws, 'explore');

      assert.calledOnceWithExactly(subscribe, 'explore:77:0', ws);
    });
  });

  describe('#leave', () => {
    it(`should take the socket out of the feed's room ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');

      viewers.leave(ws, 'dashboard');

      assert.calledOnceWithExactly(unsubscribe, 'dashboard:77:0:3', ws);
    });

    it(`should forget a socket on no feed ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');

      viewers.leave(ws, 'dashboard');

      expect(viewers.viewOf(ws)).to.equal(null);
    });

    it(`should keep a socket still on another feed ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      await viewers.join(JANE, ws, 'race');

      viewers.leave(ws, 'dashboard');

      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: KEY, carIdx: 3 });
    });
  });

  describe('closing a socket', () => {
    it(`should take it out of every room ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      await viewers.join(JANE, ws, 'events');

      ws.emit('close');

      assert.calledWithExactly(unsubscribe, 'dashboard:77:0:3', ws);
      assert.calledWithExactly(unsubscribe, 'events:77:0:3', ws);
      expect(viewers.activeViews('dashboard')).to.deep.equal([]);
    });
  });

  describe('#activeViews', () => {
    it(`should list each view with a subscriber once ${TestTypes.ORCHESTRATION}`, async () => {
      await viewers.join(JANE, socket(), 'dashboard');
      await viewers.join({ ...JANE, id: 8 }, socket(), 'dashboard');
      liveCarOf.resolves(5);
      await viewers.join({ ...JANE, id: 9 }, socket(), 'dashboard');

      expect(viewers.activeViews('dashboard')).to.deep.equal([
        { sessionKey: KEY, carIdx: 3 },
        { sessionKey: KEY, carIdx: 5 },
      ]);
    });

    it(`should leave out parked sockets ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);
      await viewers.join(JANE, socket(), 'dashboard');

      expect(viewers.activeViews('dashboard')).to.deep.equal([]);
    });

    it(`should list only the asked feed's views ${TestTypes.ORCHESTRATION}`, async () => {
      await viewers.join(JANE, socket(), 'race');

      expect(viewers.activeViews('dashboard')).to.deep.equal([]);
    });
  });

  describe('#reconcile', () => {
    it(`should move a parked socket into its view once the user is bound ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      liveCarOf.resolves(5);

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      assert.calledOnceWithExactly(subscribe, 'dashboard:77:0:5', ws);
      expect(sent(ws)).to.deep.equal([
        {
          type: 'live:scope',
          details: {
            scope: { sessionKey: KEY, carIdx: 5, isAdmin: false },
            schedules: [],
            scheduleId: null,
          },
        },
        { type: 'dashboard:reset', details: { feed: 'dashboard' } },
      ]);
    });

    it(`should send a reset for each of the socket's feeds ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      await viewers.join(JANE, ws, 'events');
      liveCarOf.resolves(5);

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      expect(sent(ws).map((m) => m.type)).to.deep.equal([
        'live:scope',
        'dashboard:reset',
        'events:reset',
      ]);
    });

    it(`should park a socket whose user left the session ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'race');
      liveCarOf.resolves(null);

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      assert.calledOnceWithExactly(unsubscribe, 'race:77:0:3', ws);
      expect(sent(ws)).to.deep.equal([
        { type: 'live:scope', details: { scope: null, schedules: [], scheduleId: null } },
        {
          type: 'system:error:not_bound',
          message: 'No live session for you',
          details: { channel: 'race' },
        },
      ]);
    });

    it(`should send nothing when the view is unchanged ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      assert.notCalled(ws.send);
    });

    it(`should keep the view and log when Redis cannot answer ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      liveCarOf.rejects(new Error('ECONNREFUSED'));

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: KEY, carIdx: 3 });
      assert.notCalled(ws.send);
      assert.calledOnce(logger.warn);
    });

    it(`should leave other users' sockets alone ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join({ ...JANE, id: 8 }, ws, 'dashboard');
      liveCarOf.resolves(5);

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      assert.notCalled(ws.send);
    });

    it(`should log a view that fails to build and still move the socket ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(null);
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      liveCarOf.resolves(5);
      snapshot.rejects(new Error('boom'));

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      expect(sent(ws).map((m) => m.type)).to.deep.equal(['live:scope']);
      assert.calledOnce(logger.warn);
    });

    it(`should not write to a closed socket ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      liveCarOf.resolves(5);
      ws.readyState = WebSocket.CLOSING;

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      assert.notCalled(ws.send);
    });
  });

  describe('several live sessions', () => {
    it(`should give each user the room of their own session ${TestTypes.ORCHESTRATION}`, async () => {
      const john = { ...JANE, id: 9 };
      const sessions: Record<number, { sessionKey: string; carIdx: number }> = {
        [JANE.id]: { sessionKey: '601:0', carIdx: 3 },
        [john.id]: { sessionKey: '602:0', carIdx: 5 },
      };
      viewers = new LiveViewers({
        config: accessApp().config as never,
        membership: { liveViewOf: async (userId: number) => sessions[userId] ?? null },
        isLive: () => true,
        playerCar: () => null,
        hasCar: () => true,
        channels: { subscribe, unsubscribe },
        subscriber,
        keyPrefix: 'hub',
        snapshot,
        logger: logger as unknown as NamespacedLogger,
      });

      await viewers.join(JANE, socket(), 'race');
      await viewers.join(john, socket(), 'race');

      expect(subscribe.args.map(([room]) => room)).to.deep.equal(['race:601:0:3', 'race:602:0:5']);
      expect(viewers.activeViews('race')).to.have.length(2);
    });
  });

  describe('several live schedules (L7)', () => {
    const DAYTONA = { id: 4, name: 'Daytona 24', sessionBase: '77', carIdx: 12 };
    const SPA = { id: 5, name: 'Spa 24', sessionBase: '78', carIdx: 8 };
    const listed = [
      { id: 4, name: 'Daytona 24' },
      { id: 5, name: 'Spa 24' },
    ];

    it(`should open a member's only live schedule, on its car ${TestTypes.ORCHESTRATION}`, async () => {
      schedulesOf.resolves([DAYTONA]);
      const ws = socket();
      expect(await viewers.join(JANE, ws, 'dashboard')).to.deep.equal({
        sessionKey: KEY,
        carIdx: 12,
      });
      expect(sent(ws)[0]).to.deep.equal({
        type: 'live:scope',
        details: {
          scope: { sessionKey: KEY, carIdx: 12, isAdmin: false },
          schedules: [{ id: 4, name: 'Daytona 24' }],
          scheduleId: 4,
        },
      });
    });

    it(`should list two and keep the oldest session until one is picked ${TestTypes.ORCHESTRATION}`, async () => {
      schedulesOf.resolves([DAYTONA, SPA]);
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      expect(sent(ws)[0].details).to.deep.include({ schedules: listed, scheduleId: null });

      expect(await viewers.pickSchedule(JANE, ws, 5)).to.equal(undefined);
      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: NEXT_KEY, carIdx: 8 });
      expect(sent(ws).at(-2)).to.deep.equal({
        type: 'live:scope',
        details: {
          scope: { sessionKey: NEXT_KEY, carIdx: 8, isAdmin: false },
          schedules: listed,
          scheduleId: 5,
        },
      });
    });

    it(`should refuse a schedule that is not one of the user's live ones ${TestTypes.ORCHESTRATION}`, async () => {
      schedulesOf.resolves([DAYTONA]);
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      expect(await viewers.pickSchedule(JANE, ws, 9)).to.deep.include({
        type: 'system:error:forbidden',
      });
      expect(await viewers.pickSchedule(JANE, socket(), 4)).to.deep.include({
        type: 'system:error:invalid-message',
      });
    });

    it(`should tell the socket when its list of schedules changes ${TestTypes.ORCHESTRATION}`, async () => {
      schedulesOf.resolves([DAYTONA]);
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      schedulesOf.resolves([DAYTONA, { ...SPA, sessionBase: '77' }]);
      await viewers.reconcile(JANE.id);
      // Two to choose from and none picked: back to the oldest bound session, and the picker lists both.
      const scopes = sent(ws).filter((m: { type: string }) => m.type === 'live:scope');
      expect(scopes.at(-1)!.details).to.deep.include({ scheduleId: null });
      expect(scopes.at(-1)!.details!.schedules).to.have.length(2);
    });
  });

  describe('#reconcileAll', () => {
    it(`should follow a new player car for an admin whose car is unknown ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.resolves(-1);
      const ws = socket();
      await viewers.join(ADMIN, ws, 'dashboard');
      live = { sessionKey: KEY, playerCar: 6 };

      ws.send.resetHistory();

      await viewers.reconcileAll();

      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: KEY, carIdx: 6 });
    });
  });

  describe('the session grace', () => {
    it(`should wait for the next session before parking a socket ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers();
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      live = { sessionKey: NEXT_KEY, playerCar: 3 };
      liveCarOf.resolves(null);

      ws.send.resetHistory();

      await viewers.reconcileAll();

      assert.notCalled(ws.send);
      clock.restore();
    });

    it(`should move straight to the next session when bound within the grace ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers();
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      live = { sessionKey: NEXT_KEY, playerCar: 3 };
      liveCarOf.resolves(null);
      ws.send.resetHistory();
      await viewers.reconcileAll();
      liveCarOf.resolves(3);

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);
      await clock.tickAsync(GRACE_MS);

      expect(sent(ws).map((m) => m.details?.scope)).to.deep.equal([
        { sessionKey: NEXT_KEY, carIdx: 3, isAdmin: false },
        undefined,
      ]);
      clock.restore();
    });

    it(`should park the socket once the grace runs out ${TestTypes.ORCHESTRATION}`, async () => {
      const clock = useFakeTimers();
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      live = null;
      liveCarOf.resolves(null);
      ws.send.resetHistory();
      await viewers.reconcileAll();

      await clock.tickAsync(GRACE_MS);

      expect(sent(ws)[0]).to.deep.equal({
        type: 'live:scope',
        details: { scope: null, schedules: [], scheduleId: null },
      });
      clock.restore();
    });

    it(`should park at once a user who left a session that goes on ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      liveCarOf.resolves(null);

      ws.send.resetHistory();

      await viewers.reconcile(JANE.id);

      expect(sent(ws)[0]).to.deep.equal({
        type: 'live:scope',
        details: { scope: null, schedules: [], scheduleId: null },
      });
    });
  });

  describe('#select', () => {
    it(`should move an admin's socket to the picked car ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(ADMIN, ws, 'race');

      ws.send.resetHistory();

      expect(await viewers.select(ADMIN, ws, 5)).to.equal(undefined);

      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: KEY, carIdx: 5 });
      expect(sent(ws)[0]).to.deep.equal({
        type: 'live:scope',
        details: {
          scope: { sessionKey: KEY, carIdx: 5, isAdmin: true },
          schedules: [],
          scheduleId: null,
        },
      });
    });

    it(`should refuse a member ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(JANE, ws, 'race');

      ws.send.resetHistory();

      expect(await viewers.select(JANE, ws, 5)).to.include({ type: 'system:error:forbidden' });
      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: KEY, carIdx: 3 });
    });

    it(`should refuse a car the session does not have ${TestTypes.ORCHESTRATION}`, async () => {
      hasCar.returns(false);
      const ws = socket();
      await viewers.join(ADMIN, ws, 'race');

      ws.send.resetHistory();

      expect(await viewers.select(ADMIN, ws, 40)).to.include({
        type: 'system:error:invalid-message',
      });
    });

    it(`should refuse a socket on no live feed ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await viewers.select(ADMIN, socket(), 5)).to.include({
        type: 'system:error:invalid-message',
      });
    });

    it(`should drop the pick when the session changes ${TestTypes.ORCHESTRATION}`, async () => {
      const ws = socket();
      await viewers.join(ADMIN, ws, 'race');
      await viewers.select(ADMIN, ws, 5);
      live = { sessionKey: NEXT_KEY, playerCar: 3 };

      ws.send.resetHistory();

      await viewers.reconcileAll();

      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: NEXT_KEY, carIdx: 3 });
    });
  });

  describe('#viewFor', () => {
    it(`should answer a member's view ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await viewers.viewFor(JANE)).to.deep.equal({ sessionKey: KEY, carIdx: 3 });
    });

    it(`should answer null for an anonymous caller ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await viewers.viewFor(undefined)).to.equal(null);
    });

    it(`should answer null when Redis cannot answer ${TestTypes.ORCHESTRATION}`, async () => {
      liveCarOf.rejects(new Error('ECONNREFUSED'));
      expect(await viewers.viewFor(JANE)).to.equal(null);
    });
  });

  describe('#start', () => {
    /** Delivers a Redis pub/sub message to the listener. */
    async function deliver(channel: string, message: string) {
      const listener = subscriber.on.getCalls().find((c) => c.args[0] === 'message')!.args[1];
      listener(channel, message);
      await new Promise((r) => setImmediate(r));
    }

    it(`should subscribe to membership changes ${TestTypes.EXTERNAL}`, async () => {
      await viewers.start();

      assert.calledOnceWithExactly(subscriber.subscribe, 'hub:session-members:changed');
    });

    it(`should re-check the changed user's sockets ${TestTypes.EXTERNAL}`, async () => {
      liveCarOf.resolves(null);
      const ws = socket();
      await viewers.join(JANE, ws, 'dashboard');
      await viewers.start();
      liveCarOf.resolves(5);

      ws.send.resetHistory();

      await deliver(
        'hub:session-members:changed',
        JSON.stringify({ sessionKey: KEY, userId: JANE.id }),
      );

      expect(viewers.viewOf(ws)).to.deep.equal({ sessionKey: KEY, carIdx: 5 });
    });

    it(`should ignore other channels ${TestTypes.EXTERNAL}`, async () => {
      await viewers.start();
      await deliver('hub:events', '{}');

      assert.notCalled(logger.warn);
    });

    it(`should log and ignore a malformed message ${TestTypes.EXTERNAL}`, async () => {
      await viewers.start();
      await deliver('hub:session-members:changed', 'not json');

      assert.calledOnce(logger.warn);
    });
  });
});
