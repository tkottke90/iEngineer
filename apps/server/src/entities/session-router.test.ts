import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { ClientFrames } from './telemetry-store.js';
import type { SessionContext } from './session-context.js';
import type { SessionRegistry } from './session-registry.js';
import { LEGACY_CLIENT, QUARANTINE_AFTER, SessionRouter } from './session-router.js';

// Payloads as they reach the handlers: telemetry already rebuilt by `parseEntries` (SDK names, `_client`), events
// as the publisher's JSON (`client_id`). Shapes follow packages/types/src/redis-events.ts.
const livePayload = (client?: string) => JSON.stringify({ _ts: 1, _client: client, Speed: 61.2 });
const sessionPayload = (client?: string) =>
  JSON.stringify({ _ts: 1, _client: client, FuelLevel: 42.5 });
const sessionEvent = (client = 'rig-1', over: Partial<SessionEvent> = {}): SessionEvent => ({
  active: true,
  ts: 1_000,
  client_id: client,
  track_name: 'limerock',
  player_car_name: 'Mazda MX-5',
  player_car_idx: 0,
  session_type: 'Race',
  wall_clock_time: '12:00',
  sub_session_id: 601,
  ...over,
});
const connectionPayload = (status: string, client = 'rig-1', ts = 777) =>
  JSON.stringify({ status, ts, client_id: client });

const NOW = 10_000;

/** A session context whose handlers the test watches; it decides what each client's entry does. */
function fakeContext(base: string) {
  return {
    base,
    key: `${base}:0` as string | null,
    handlerMs: 0,
    failures: 0,
    live: stub().resolves(),
    session: stub().resolves(),
    sessionEvent: stub().resolves(),
    connectionEvent: stub().resolves(),
    leave: stub().resolves(),
    end: stub(),
  };
}
type FakeContext = ReturnType<typeof fakeContext>;

describe('SessionRouter', () => {
  let contexts: Map<string, FakeContext>;
  let closedListeners: Array<(c: SessionContext) => void>;
  let registry: {
    clients: ClientFrames;
    maxLive: number;
    full: boolean;
    byBase: (base: string) => FakeContext | null;
    open: SinonStub;
    close: SinonStub;
    onClosed: (l: (c: SessionContext) => void) => () => void;
  };
  let linker: { seen: SinonStub };
  let membership: { onClientEvent: SinonStub };
  let logger: { warn: SinonStub; error: SinonStub };
  let router: SessionRouter;

  const ctx = (base: string) => contexts.get(base)!;
  const event = async (client = 'rig-1', over: Partial<SessionEvent> = {}) =>
    router.sessionEvent(JSON.stringify(sessionEvent(client, over)));

  beforeEach(() => {
    contexts = new Map();
    closedListeners = [];
    registry = {
      clients: new ClientFrames(),
      maxLive: 10,
      full: false,
      byBase: (base) => contexts.get(base) ?? null,
      open: stub().callsFake((base: string) => {
        const c = fakeContext(base);
        contexts.set(base, c);
        return c;
      }),
      close: stub().callsFake((c: FakeContext) => {
        contexts.delete(c.base);
        closedListeners.forEach((l) => l(c as unknown as SessionContext));
      }),
      onClosed: (l) => (closedListeners.push(l), () => undefined),
    };
    linker = { seen: stub().resolves() };
    membership = { onClientEvent: stub().resolves() };
    logger = { warn: stub(), error: stub() };
    router = new SessionRouter({
      registry: registry as unknown as SessionRegistry,
      logger: logger as unknown as NamespacedLogger,
      now: () => NOW,
      linker,
      membership,
    });
  });

  afterEach(() => restore());

  describe('routing by session base', () => {
    it(`should open a context for a new session base ${TestTypes.ORCHESTRATION}`, async () => {
      await event();

      assert.calledOnceWithExactly(registry.open, '601');
      assert.calledOnceWithExactly(ctx('601').sessionEvent, 'rig-1', sessionEvent(), NOW);
    });

    it(`should put a second client of the same session in the same context ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      await event('rig-2');

      assert.calledOnce(registry.open);
      assert.calledWith(ctx('601').sessionEvent, 'rig-2');
    });

    it(`should open another context for another session ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      await event('rig-2', { sub_session_id: 602 });

      expect([...contexts.keys()]).to.deep.equal(['601', '602']);
    });

    it(`should give each client's offline session its own base ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1', { sub_session_id: 0, session_id: 0, ts: 5 });
      await event('rig-2', { sub_session_id: 0, session_id: 0, ts: 5 });

      expect([...contexts.keys()]).to.deep.equal(['local-rig-1-5', 'local-rig-2-5']);
    });

    it(`should keep a client's offline session across its later events ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1', { sub_session_id: 0, session_id: 0, ts: 5 });
      await event('rig-1', { sub_session_id: 0, session_id: 0, ts: 9 });

      expect([...contexts.keys()]).to.deep.equal(['local-rig-1-5']);
    });

    it(`should send a client's frames to its session's context ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      await event('rig-2', { sub_session_id: 602 });

      await router.live(livePayload('rig-2'));

      assert.notCalled(ctx('601').live);
      assert.calledOnce(ctx('602').live);
    });

    it(`should only record the frames of a client in no session yet ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live(livePayload('rig-1'));

      expect(registry.clients.get('rig-1')).to.not.equal(undefined);
      assert.notCalled(registry.open);
    });

    it(`should send a client's inactive event to the session it is in ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');

      await event('rig-1', { active: false });

      assert.calledTwice(ctx('601').sessionEvent);
      assert.calledOnce(registry.open);
    });

    it(`should tell the session a client left it for another ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');

      await event('rig-1', { sub_session_id: 602 });

      assert.calledOnceWithExactly(ctx('601').leave, 'rig-1');
    });

    it(`should leave the session alone when a client sends its next event in it ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');

      await event('rig-1');

      assert.notCalled(ctx('601').leave);
    });

    it(`should forget the clients of a closed context ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      const closed = ctx('601');
      registry.close(closed);

      await router.live(livePayload('rig-1'));

      assert.notCalled(closed.live);
    });

    it(`should tell the membership which session base the client is in ${TestTypes.ORCHESTRATION}`, async () => {
      const e = sessionEvent('rig-1', { sub_session_id: 602 });

      await router.sessionEvent(JSON.stringify(e));

      assert.calledOnceWithExactly(membership.onClientEvent, 'rig-1', e, '602');
    });
  });

  describe('the cap', () => {
    it(`should record a session over the cap without analysing it ${TestTypes.ORCHESTRATION}`, async () => {
      registry.full = true;

      await event('rig-1');
      await router.live(livePayload('rig-1'));

      assert.notCalled(registry.open);
      expect(registry.clients.get('rig-1')?.live).to.not.equal(null);
    });

    it(`should warn once per session over the cap ${TestTypes.ORCHESTRATION}`, async () => {
      registry.full = true;

      await event('rig-1');
      await event('rig-1');

      assert.calledOnce(logger.warn);
    });

    it(`should tell the membership a client over the cap is in no session ${TestTypes.ORCHESTRATION}`, async () => {
      registry.full = true;
      const e = sessionEvent();

      await router.sessionEvent(JSON.stringify(e));

      assert.calledOnceWithExactly(membership.onClientEvent, 'rig-1', e, null);
    });

    it(`should open the session on its next event once a slot frees ${TestTypes.ORCHESTRATION}`, async () => {
      registry.full = true;
      await event('rig-1');
      registry.full = false;

      await event('rig-1');

      assert.calledOnceWithExactly(registry.open, '601');
    });
  });

  describe('failures', () => {
    it(`should log a failure with its session and keep routing ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      ctx('601').live.rejects(new Error('boom'));

      await router.live(livePayload('rig-1'));

      assert.calledOnce(logger.warn);
      expect(logger.warn.firstCall.args[1]).to.include({ sessionKey: '601:0', failures: 1 });
    });

    it(`should keep one session's failure out of another session ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      await event('rig-2', { sub_session_id: 602 });
      ctx('601').live.rejects(new Error('boom'));

      await router.live(livePayload('rig-1'));
      await router.live(livePayload('rig-2'));

      assert.calledOnce(ctx('602').live);
      expect(ctx('602').failures).to.equal(0);
    });

    it(`should count failures again from zero after a success ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      ctx('601').live.onFirstCall().rejects(new Error('boom'));

      await router.live(livePayload('rig-1'));
      await router.live(livePayload('rig-1'));

      expect(ctx('601').failures).to.equal(0);
    });

    it(`should quarantine a session that keeps failing ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');
      const failing = ctx('601');
      failing.live.rejects(new Error('boom'));

      for (let i = 0; i < QUARANTINE_AFTER; i++) await router.live(livePayload('rig-1'));

      assert.calledOnce(failing.end);
      assert.calledOnceWithExactly(registry.close, failing);
      assert.calledOnce(logger.error);
    });

    it(`should time each session's handling ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1');

      await router.live(livePayload('rig-1'));

      expect(ctx('601').handlerMs).to.be.greaterThan(0);
    });
  });

  describe('decoding and recording', () => {
    beforeEach(async () => {
      await event('rig-1');
    });

    it(`should record a live frame with no client under the legacy id ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live(livePayload());

      expect(registry.clients.get(LEGACY_CLIENT)).to.not.equal(undefined);
    });

    it(`should hand every client's live frame in a session to it, with the client ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-2');

      await router.live(livePayload('rig-2'));

      assert.calledOnceWithExactly(
        ctx('601').live,
        'rig-2',
        registry.clients.get('rig-2')!.live,
        NOW,
      );
    });

    it(`should ignore a payload that is not JSON ${TestTypes.ORCHESTRATION}`, async () => {
      const before = registry.clients.clients.size;

      await router.live('not json');

      expect(registry.clients.clients.size).to.equal(before);
    });

    it(`should hand a client's session frame to its session ${TestTypes.ORCHESTRATION}`, async () => {
      await router.session(sessionPayload('rig-1'));

      assert.calledOnceWithExactly(
        ctx('601').session,
        'rig-1',
        registry.clients.get('rig-1')!.session,
        NOW,
      );
    });

    it(`should record an inactive event as no session info ${TestTypes.ORCHESTRATION}`, async () => {
      await event('rig-1', { active: false });

      expect(registry.clients.get('rig-1')?.sessionInfo).to.equal(null);
    });

    it(`should show every client's event to the linker ${TestTypes.ORCHESTRATION}`, async () => {
      const e = sessionEvent('rig-2');

      await router.sessionEvent(JSON.stringify(e));

      assert.calledWith(linker.seen, 'rig-2', e);
    });

    it(`should log and ignore a malformed session event ${TestTypes.ORCHESTRATION}`, async () => {
      await router.sessionEvent(JSON.stringify({ active: 'yes' }));

      assert.calledOnce(logger.warn);
    });

    it(`should record whether the client's iRacing is connected ${TestTypes.ORCHESTRATION}`, async () => {
      await router.connectionEvent(connectionPayload('Disconnected'));

      expect(registry.clients.get('rig-1')?.iracingConnected).to.equal(false);
      assert.calledOnce(ctx('601').connectionEvent);
    });

    it(`should log and ignore a malformed connection event ${TestTypes.ORCHESTRATION}`, async () => {
      await router.connectionEvent(JSON.stringify({ status: 7 }));

      assert.calledOnce(logger.warn);
    });
  });
  describe('client versions', () => {
    const framed = (client: string, version?: string) =>
      JSON.stringify({ _ts: 1, _client: client, _client_version: version, Speed: 61.2 });

    beforeEach(() => {
      router = new SessionRouter({
        registry: registry as unknown as SessionRegistry,
        logger: logger as unknown as NamespacedLogger,
        now: () => NOW,
        linker,
        membership,
        compatibleVersion: (v) => v !== null && v.startsWith('1.'),
      });
    });

    it(`should pass a compatible client's frames on ${TestTypes.ORCHESTRATION}`, async () => {
      await event();
      await router.live(framed('rig-1', '1.4.2'));

      assert.calledOnce(ctx('601').live);
      expect(router.refusedClients().size).to.equal(0);
    });

    it(`should drop an incompatible client's frames, record nothing and warn once ${TestTypes.ORCHESTRATION}`, async () => {
      await event();
      await router.live(framed('rig-1', '2.0.0'));
      await router.session(framed('rig-1', '2.0.0'));
      await router.live(framed('rig-1', '2.0.0'));

      assert.notCalled(ctx('601').live);
      assert.notCalled(ctx('601').session);
      expect(registry.clients.get('rig-1')?.live ?? null).to.equal(null);
      assert.calledOnce(logger.warn);
      expect(router.refusedClients().get('rig-1')).to.deep.equal({ version: '2.0.0', dropped: 3 });
    });

    it(`should refuse a client that sends no version ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live(framed('rig-1'));

      expect(router.refusedClients().get('rig-1')).to.deep.equal({ version: null, dropped: 1 });
    });

    it(`should drop a refused client's events too ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live(framed('rig-1', '2.0.0'));
      await event();
      await router.connectionEvent(connectionPayload('Disconnected'));

      expect(contexts.size).to.equal(0);
      assert.notCalled(membership.onClientEvent);
    });

    it(`should accept the client again once it sends a compatible version ${TestTypes.ORCHESTRATION}`, async () => {
      await router.live(framed('rig-1', '2.0.0'));
      await router.live(framed('rig-1', '1.9.0'));
      await event();

      expect(router.refusedClients().size).to.equal(0);
      assert.calledOnce(registry.open);
    });
  });
});
