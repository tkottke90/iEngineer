import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { ClientFrames } from './telemetry-store.js';
import type { SessionRegistry } from './session-registry.js';
import { LEGACY_CLIENT, SessionRouter } from './session-router.js';

// Payloads as they reach the handlers: telemetry already rebuilt by `parseEntries` (SDK names, `_client`), events
// as the publisher's JSON (`client_id`). Shapes follow packages/types/src/redis-events.ts.
const livePayload = (client?: string) => JSON.stringify({ _ts: 1, _client: client, Speed: 61.2 });
const sessionPayload = (client?: string) => JSON.stringify({ _ts: 1, _client: client, FuelLevel: 42.5 });
const activeSessionEvent = (client = 'rig-1', over: Partial<SessionEvent> = {}): SessionEvent => ({
  active: true,
  ts: 1_000,
  client_id: client,
  track_name: 'limerock',
  player_car_name: 'Mazda MX-5',
  player_car_idx: 0,
  session_type: 'Race',
  wall_clock_time: '12:00',
  ...over,
});
const connectionPayload = (status: string, client = 'rig-1', ts = 777) =>
  JSON.stringify({ status, ts, client_id: client });

const NOW = 10_000;

describe('SessionRouter', () => {
  let context: {
    accept: SinonStub;
    live: SinonStub;
    session: SinonStub;
    sessionEvent: SinonStub;
    connectionEvent: SinonStub;
  };
  let clients: ClientFrames;
  let linker: { seen: SinonStub };
  let membership: { onClientEvent: SinonStub };
  let logger: { warn: SinonStub };
  let router: SessionRouter;

  beforeEach(() => {
    context = {
      accept: stub().returns(true),
      live: stub().resolves(),
      session: stub().resolves(),
      sessionEvent: stub().resolves(),
      connectionEvent: stub().resolves(),
    };
    clients = new ClientFrames();
    linker = { seen: stub().resolves() };
    membership = { onClientEvent: stub().resolves() };
    logger = { warn: stub() };
    const registry = { clients, oldest: () => context } as unknown as SessionRegistry;
    router = new SessionRouter({
      registry,
      logger: logger as unknown as NamespacedLogger,
      now: () => NOW,
      linker,
      membership,
    });
  });

  afterEach(() => restore());

  describe('#live', () => {
    it(`should record the client's frame and hand it to its session ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live(livePayload('rig-1'));

      expect(clients.get('rig-1')).to.include({ liveReceivedAt: NOW });
      assert.calledOnceWithExactly(context.accept, 'rig-1', NOW);
      assert.calledOnceWithExactly(context.live, clients.get('rig-1')!.live, NOW);
    });

    it(`should record a frame with no client under the legacy id ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live(livePayload());

      expect(clients.get(LEGACY_CLIENT)).to.not.equal(undefined);
    });

    it(`should only record a client that does not drive its session ${TestTypes.ORCHESTRATION}`, async () => {
      context.accept.returns(false);

      await router.live(livePayload('rig-2'));

      expect(clients.get('rig-2')).to.not.equal(undefined);
      assert.notCalled(context.live);
    });

    it(`should ignore a payload that is not JSON ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live('not json');

      expect(clients.clients.size).to.equal(0);
      assert.notCalled(context.accept);
    });
  });

  describe('#session', () => {
    it(`should record the client's frame and hand it to its session ${TestTypes.ORCHESTRATION}`, async () => {
      await router.session(sessionPayload('rig-1'));

      expect(clients.get('rig-1')).to.include({ sessionReceivedAt: NOW });
      assert.calledOnceWithExactly(context.session, clients.get('rig-1')!.session, NOW);
    });

    it(`should only record a client that does not drive its session ${TestTypes.ORCHESTRATION}`, async () => {
      context.accept.returns(false);

      await router.session(sessionPayload('rig-2'));

      assert.notCalled(context.session);
    });
  });

  describe('#sessionEvent', () => {
    it(`should record an active event as the client's session info ${TestTypes.ORCHESTRATION}`, async () => {
      const event = activeSessionEvent();

      await router.sessionEvent(JSON.stringify(event));

      expect(clients.get('rig-1')?.sessionInfo).to.deep.equal(event);
    });

    it(`should record an inactive event as no session info ${TestTypes.ORCHESTRATION}`, async () => {
      await router.sessionEvent(JSON.stringify(activeSessionEvent('rig-1', { active: false })));

      expect(clients.get('rig-1')?.sessionInfo).to.equal(null);
    });

    it(`should show every client's event to the linker ${TestTypes.ORCHESTRATION}`, async () => {
      context.accept.returns(false);
      const event = activeSessionEvent('rig-2');

      await router.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(linker.seen, 'rig-2', event);
    });

    it(`should tell the membership whether the client drives its session ${TestTypes.ORCHESTRATION}`, async () => {
      context.accept.returns(false);
      const event = activeSessionEvent('rig-2');

      await router.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(membership.onClientEvent, 'rig-2', event, false);
    });

    it(`should hand the driving client's event to its session ${TestTypes.ORCHESTRATION}`, async () => {
      const event = activeSessionEvent();

      await router.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(context.sessionEvent, event, NOW);
    });

    it(`should not hand a recorded client's event to the session ${TestTypes.ORCHESTRATION}`, async () => {
      context.accept.returns(false);

      await router.sessionEvent(JSON.stringify(activeSessionEvent('rig-2')));

      assert.notCalled(context.sessionEvent);
    });

    it(`should log and ignore a malformed event ${TestTypes.ORCHESTRATION}`, async () => {
      await router.sessionEvent(JSON.stringify({ active: 'yes' }));

      assert.calledOnce(logger.warn);
      assert.notCalled(linker.seen);
      assert.notCalled(context.accept);
    });
  });

  describe('#connectionEvent', () => {
    it(`should record whether the client's iRacing is connected ${TestTypes.ORCHESTRATION}`, async () => {
      await router.connectionEvent(connectionPayload('Disconnected'));

      expect(clients.get('rig-1')?.iracingConnected).to.equal(false);
    });

    it(`should hand the driving client's event to its session ${TestTypes.ORCHESTRATION}`, async () => {
      await router.connectionEvent(connectionPayload('Connected'));

      assert.calledOnceWithExactly(context.connectionEvent, { status: 'Connected', ts: 777, client_id: 'rig-1' }, NOW);
    });

    it(`should log and ignore a malformed event ${TestTypes.ORCHESTRATION}`, async () => {
      await router.connectionEvent(JSON.stringify({ status: 7 }));

      assert.calledOnce(logger.warn);
      assert.notCalled(context.accept);
    });
  });
});
