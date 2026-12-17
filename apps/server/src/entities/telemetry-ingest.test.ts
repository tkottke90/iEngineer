import { expect } from 'chai';
import { assert, createStubInstance, match, restore, stub, type SinonStubbedInstance } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CLIENT_STALE_MS, LEGACY_CLIENT, TelemetryIngest } from './telemetry-ingest.js';
import { TelemetryStore } from './telemetry-store.js';

// Payloads as they reach the handlers: telemetry already rebuilt by `parseEntries` (SDK names, `_client`), events
// as the publisher's JSON (`client_id`). Shapes follow packages/types/src/redis-events.ts.
function livePayload(client?: string) {
  return JSON.stringify({ _ts: 1, _client: client, Speed: 61.2 });
}

function sessionPayload(client?: string) {
  return JSON.stringify({ _ts: 1, _client: client, FuelLevel: 42.5 });
}

function activeSessionEvent(client = 'rig-1'): SessionEvent {
  return {
    active: true,
    ts: 1_000,
    client_id: client,
    track_name: 'limerock',
    player_car_name: 'Mazda MX-5',
    player_car_idx: 0,
    session_type: 'Race',
    wall_clock_time: '12:00',
  };
}

function connectionPayload(status: string, client = 'rig-1', ts = 777) {
  return JSON.stringify({ status, ts, client_id: client });
}

describe('TelemetryIngest', () => {
  let store: SinonStubbedInstance<TelemetryStore>;
  let clock: number;
  let ingest: TelemetryIngest;

  beforeEach(() => {
    store = createStubInstance(TelemetryStore);
    clock = 10_000;
    const logger = { warn: stub(), info: stub(), debug: stub(), error: stub() };
    ingest = new TelemetryIngest(store, logger as unknown as NamespacedLogger, () => clock);
  });

  afterEach(() => {
    restore();
  });

  describe('client acceptance', () => {
    it(`should report no accepted client when nothing has been received ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.acceptedClient()).to.equal(null);
    });

    it(`should accept the first client that sends ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      expect(ingest.acceptedClient()).to.equal('rig-1');
    });

    it(`should accept the entry under the legacy id when the entry has no client id ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload());

      expect(ingest.acceptedClient()).to.equal(LEGACY_CLIENT);
      assert.calledOnceWithExactly(store.recordClient, LEGACY_CLIENT, match.object, clock);
      assert.calledOnce(store.setLive);
    });

    it(`should only record another client when it sends while the accepted client is fresh ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));
      store.setLive.resetHistory();

      clock += 1_000;
      ingest.live(livePayload('rig-2'));

      assert.calledWith(store.recordClient, 'rig-2', match.object, clock);
      assert.notCalled(store.setLive);
      expect(ingest.acceptedClient()).to.equal('rig-1');
    });

    it(`should keep the accepted client when another client sends after exactly CLIENT_STALE_MS ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));
      store.setLive.resetHistory();

      clock += CLIENT_STALE_MS;
      ingest.live(livePayload('rig-2'));

      assert.notCalled(store.setLive);
      expect(ingest.acceptedClient()).to.equal('rig-1');
    });

    it(`should hand over to another client when the accepted client is silent for more than CLIENT_STALE_MS ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));
      store.setLive.resetHistory();

      clock += CLIENT_STALE_MS + 1;
      ingest.live(livePayload('rig-2'));

      assert.calledOnceWithExactly(store.setLive, match.has('clientId', 'rig-2'), clock);
      expect(ingest.acceptedClient()).to.equal('rig-2');
    });

    it(`should only record the previous client when it returns after a handover ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));
      clock += CLIENT_STALE_MS + 1;
      ingest.live(livePayload('rig-2'));
      store.setLive.resetHistory();

      clock += 1;
      ingest.live(livePayload('rig-1'));

      assert.calledWith(store.recordClient, 'rig-1', match.object, clock);
      assert.notCalled(store.setLive);
      expect(ingest.acceptedClient()).to.equal('rig-2');
    });

    it(`should keep the accepted client when it kept sending within CLIENT_STALE_MS of the other client ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));
      clock += 3_000;
      ingest.live(livePayload('rig-1'));
      store.setLive.resetHistory();

      clock += 4_000;
      ingest.live(livePayload('rig-2'));

      assert.notCalled(store.setLive);
      expect(ingest.acceptedClient()).to.equal('rig-1');
    });

    it(`should not refresh the accepted client when a rejected client sends ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));
      clock += 3_000;
      ingest.live(livePayload('rig-2'));
      store.setLive.resetHistory();

      clock += CLIENT_STALE_MS - 3_000 + 1;
      ingest.live(livePayload('rig-2'));

      assert.calledOnce(store.setLive);
      expect(ingest.acceptedClient()).to.equal('rig-2');
    });

    it(`should apply one accepted client across streams when another client sends on a different stream ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      clock += 1_000;
      ingest.session(sessionPayload('rig-2'));

      assert.calledWith(store.recordClient, 'rig-2', match.object, clock);
      assert.notCalled(store.setSessionFrame);
    });

    it(`should accept the client when its first entry is an event ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent(connectionPayload('Connected', 'rig-3'));

      expect(ingest.acceptedClient()).to.equal('rig-3');
    });
  });

  describe('#onAcceptedChange', () => {
    it(`should tell the listener when the first client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      ingest.onAcceptedChange(listener);

      ingest.live(livePayload('rig-1'));

      assert.calledOnce(listener);
    });

    it(`should not tell the listener again while the same client sends ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      ingest.onAcceptedChange(listener);

      ingest.live(livePayload('rig-1'));
      ingest.live(livePayload('rig-1'));

      assert.calledOnce(listener);
    });

    it(`should tell the listener when another client takes over ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      ingest.live(livePayload('rig-1'));
      ingest.onAcceptedChange(listener);

      clock += CLIENT_STALE_MS + 1;
      ingest.live(livePayload('rig-2'));

      assert.calledOnce(listener);
    });

    it(`should not tell the listener about a client that is only recorded ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      ingest.live(livePayload('rig-1'));
      ingest.onAcceptedChange(listener);

      ingest.live(livePayload('rig-2'));

      assert.notCalled(listener);
    });

    it(`should stop telling a removed listener ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      ingest.onAcceptedChange(listener)();

      ingest.live(livePayload('rig-1'));

      assert.notCalled(listener);
    });

    it(`should keep accepting when a listener throws ${TestTypes.ORCHESTRATION}`, () => {
      ingest.onAcceptedChange(() => {
        throw new Error('boom');
      });

      ingest.live(livePayload('rig-1'));

      expect(ingest.acceptedClient()).to.equal('rig-1');
    });
  });

  describe('#live', () => {
    it(`should record the client's frame and set the live frame when the client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      assert.calledOnceWithExactly(
        store.recordClient,
        'rig-1',
        { live: match.has('clientId', 'rig-1'), liveReceivedAt: clock },
        clock,
      );
      assert.calledOnceWithExactly(store.setLive, match.has('clientId', 'rig-1'), clock);
    });

    it(`should pass the same decoded frame to the client record and the live frame ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      expect(store.setLive.firstCall.args[0]).to.equal(store.recordClient.firstCall.args[1].live);
    });

    it(`should record the client before setting the live frame ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      assert.callOrder(store.recordClient, store.setLive);
    });

    it(`should use the receive time as the frame timestamp when the entry has no _ts ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(JSON.stringify({ _client: 'rig-1' }));

      assert.calledOnceWithExactly(store.setLive, match.has('ts', clock), clock);
    });

    it(`should touch neither the session frame nor the connection ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      assert.notCalled(store.setSessionFrame);
      assert.notCalled(store.setSessionInfo);
      assert.notCalled(store.setConnection);
    });

    it(`should call the store not at all when the payload is not JSON ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live('not json');

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setLive);
    });

    it(`should call the store not at all when the payload is not a JSON object ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live('42');

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setLive);
    });

    it(`should accept no client when the payload is malformed ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live('not json');

      expect(ingest.acceptedClient()).to.equal(null);
    });

    it(`should return the frame it stored when the client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      const frame = ingest.live(livePayload('rig-1'));

      expect(frame).to.include({ clientId: 'rig-1', speed: 61.2 });
      expect(frame).to.equal(store.setLive.firstCall.args[0]);
    });

    it(`should return null when the payload is malformed ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.live('not json')).to.equal(null);
    });

    it(`should return null when another client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      expect(ingest.live(livePayload('rig-2'))).to.equal(null);
    });
  });

  describe('#session', () => {
    it(`should record the client's frame and set the session frame when the client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.session(sessionPayload('rig-1'));

      assert.calledOnceWithExactly(
        store.recordClient,
        'rig-1',
        { session: match.has('clientId', 'rig-1'), sessionReceivedAt: clock },
        clock,
      );
      assert.calledOnceWithExactly(store.setSessionFrame, match.has('clientId', 'rig-1'), clock);
    });

    it(`should pass the same decoded frame to the client record and the session frame ${TestTypes.ORCHESTRATION}`, () => {
      ingest.session(sessionPayload('rig-1'));

      expect(store.setSessionFrame.firstCall.args[0]).to.equal(
        store.recordClient.firstCall.args[1].session,
      );
    });

    it(`should record the frame under the legacy id when the entry has no client id ${TestTypes.ORCHESTRATION}`, () => {
      ingest.session(sessionPayload());

      assert.calledOnceWithExactly(store.recordClient, LEGACY_CLIENT, match.object, clock);
      assert.calledOnce(store.setSessionFrame);
    });

    it(`should only record the frame when another client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.session(sessionPayload('rig-1'));
      store.setSessionFrame.resetHistory();

      ingest.session(sessionPayload('rig-2'));

      assert.calledWith(store.recordClient, 'rig-2', match.object, clock);
      assert.notCalled(store.setSessionFrame);
    });

    it(`should touch neither the live frame nor the connection ${TestTypes.ORCHESTRATION}`, () => {
      ingest.session(sessionPayload('rig-1'));

      assert.notCalled(store.setLive);
      assert.notCalled(store.setSessionInfo);
      assert.notCalled(store.setConnection);
    });

    it(`should call the store not at all when the payload is not JSON ${TestTypes.ORCHESTRATION}`, () => {
      ingest.session('{broken');

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setSessionFrame);
    });

    it(`should return the frame it stored when the client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      const frame = ingest.session(sessionPayload('rig-1'));

      expect(frame).to.include({ clientId: 'rig-1', fuelLevel: 42.5 });
      expect(frame).to.equal(store.setSessionFrame.firstCall.args[0]);
    });

    it(`should return null when the payload is malformed ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.session('{broken')).to.equal(null);
    });

    it(`should return null when another client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.session(sessionPayload('rig-1'));

      expect(ingest.session(sessionPayload('rig-2'))).to.equal(null);
    });
  });

  describe('#sessionEvent', () => {
    it(`should record and set the session info and mark iRacing connected when an active event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      const event = activeSessionEvent();

      ingest.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(store.recordClient, 'rig-1', { sessionInfo: event }, clock);
      assert.calledOnceWithExactly(store.setSessionInfo, event);
      assert.calledOnceWithExactly(store.setConnection, true, clock);
    });

    it(`should record and set null session info without touching the connection when the event is inactive ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent(JSON.stringify({ active: false, ts: 1_000, client_id: 'rig-1' }));

      assert.calledOnceWithExactly(store.recordClient, 'rig-1', { sessionInfo: null }, clock);
      assert.calledOnceWithExactly(store.setSessionInfo, null);
      assert.notCalled(store.setConnection);
    });

    it(`should record the event under the legacy id when client_id is empty ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent(JSON.stringify(activeSessionEvent('')));

      assert.calledOnceWithExactly(store.recordClient, LEGACY_CLIENT, match.object, clock);
      expect(ingest.acceptedClient()).to.equal(LEGACY_CLIENT);
    });

    it(`should record the event under the legacy id when client_id is missing ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent(JSON.stringify({ active: false, ts: 1_000 }));

      assert.calledOnceWithExactly(store.recordClient, LEGACY_CLIENT, match.object, clock);
    });

    it(`should only record the event when another client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));
      const event = activeSessionEvent('rig-2');

      ingest.sessionEvent(JSON.stringify(event));

      assert.calledWith(store.recordClient, 'rig-2', { sessionInfo: event }, clock);
      assert.notCalled(store.setSessionInfo);
      assert.notCalled(store.setConnection);
    });

    it(`should show the event to the iRacing linker when its client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      const seen = stub().resolves();
      const linked = new TelemetryIngest(store, { warn: stub() } as unknown as NamespacedLogger, () => clock, { seen });
      const event = activeSessionEvent('rig-1');

      linked.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(seen, 'rig-1', event);
    });

    it(`should show the event to the iRacing linker when its client is only recorded ${TestTypes.ORCHESTRATION}`, () => {
      const seen = stub().resolves();
      const linked = new TelemetryIngest(store, { warn: stub() } as unknown as NamespacedLogger, () => clock, { seen });
      linked.live(livePayload('rig-1'));
      const event = activeSessionEvent('rig-2');

      linked.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(seen, 'rig-2', event);
    });

    it(`should tell the membership about an accepted client's event ${TestTypes.ORCHESTRATION}`, () => {
      const onClientEvent = stub().resolves();
      const watched = new TelemetryIngest(store, { warn: stub() } as unknown as NamespacedLogger, () => clock, undefined, {
        onClientEvent,
      });
      const event = activeSessionEvent('rig-1');

      watched.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(onClientEvent, 'rig-1', event, true);
    });

    it(`should tell the membership about a client that is only recorded ${TestTypes.ORCHESTRATION}`, () => {
      const onClientEvent = stub().resolves();
      const watched = new TelemetryIngest(store, { warn: stub() } as unknown as NamespacedLogger, () => clock, undefined, {
        onClientEvent,
      });
      watched.live(livePayload('rig-1'));
      const event = activeSessionEvent('rig-2');

      watched.sessionEvent(JSON.stringify(event));

      assert.calledOnceWithExactly(onClientEvent, 'rig-2', event, false);
    });

    it(`should not show a malformed event to the iRacing linker ${TestTypes.ORCHESTRATION}`, () => {
      const seen = stub().resolves();
      const linked = new TelemetryIngest(store, { warn: stub() } as unknown as NamespacedLogger, () => clock, { seen });

      linked.sessionEvent('not json');

      assert.notCalled(seen);
    });

    it(`should call the store not at all when the payload is not JSON ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent('not json');

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setSessionInfo);
      assert.notCalled(store.setConnection);
    });

    it(`should call the store not at all when an active event lacks the session details ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent(JSON.stringify({ active: true, ts: 1_000, client_id: 'rig-1' }));

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setSessionInfo);
      assert.notCalled(store.setConnection);
    });

    it(`should call the store not at all when the event has no timestamp ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent(JSON.stringify({ active: false, client_id: 'rig-1' }));

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setSessionInfo);
    });

    it(`should call the store not at all when active is not a boolean ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent(JSON.stringify({ ...activeSessionEvent(), active: 'true' }));

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setSessionInfo);
    });

    it(`should accept no client when the event is malformed ${TestTypes.ORCHESTRATION}`, () => {
      ingest.sessionEvent(JSON.stringify({ active: true, ts: 1_000, client_id: 'rig-1' }));

      expect(ingest.acceptedClient()).to.equal(null);
    });

    it(`should return the parsed event when an active event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      const event = activeSessionEvent();

      expect(ingest.sessionEvent(JSON.stringify(event))).to.deep.equal(event);
    });

    it(`should return the parsed event when an inactive event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      expect(
        ingest.sessionEvent(JSON.stringify({ active: false, ts: 1_000, client_id: 'rig-1' })),
      ).to.deep.equal({
        active: false,
        ts: 1_000,
        client_id: 'rig-1',
      });
    });

    it(`should return null when the payload is not JSON ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.sessionEvent('not json')).to.equal(null);
    });

    it(`should return null when the event is malformed ${TestTypes.ORCHESTRATION}`, () => {
      expect(
        ingest.sessionEvent(JSON.stringify({ active: true, ts: 1_000, client_id: 'rig-1' })),
      ).to.equal(null);
    });

    it(`should return null when another client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      expect(ingest.sessionEvent(JSON.stringify(activeSessionEvent('rig-2')))).to.equal(null);
    });
  });

  describe('#connectionEvent', () => {
    it(`should record the client and set connected at the event time when a Connected event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent(connectionPayload('Connected', 'rig-1', 777));

      assert.calledOnceWithExactly(store.recordClient, 'rig-1', { iracingConnected: true }, clock);
      assert.calledOnceWithExactly(store.setConnection, true, 777);
    });

    it(`should leave the session info alone when a Connected event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent(connectionPayload('Connected'));

      assert.notCalled(store.setSessionInfo);
    });

    it(`should record the client, set disconnected at the event time and clear the session info when a Disconnected event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent(connectionPayload('Disconnected', 'rig-1', 888));

      assert.calledOnceWithExactly(store.recordClient, 'rig-1', { iracingConnected: false }, clock);
      assert.calledOnceWithExactly(store.setConnection, false, 888);
      assert.calledOnceWithExactly(store.setSessionInfo, null);
    });

    it(`should record the event under the legacy id when client_id is missing ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent(JSON.stringify({ status: 'Connected', ts: 777 }));

      assert.calledOnceWithExactly(
        store.recordClient,
        LEGACY_CLIENT,
        { iracingConnected: true },
        clock,
      );
    });

    it(`should only record the event when another client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      ingest.connectionEvent(connectionPayload('Disconnected', 'rig-2'));

      assert.calledWith(store.recordClient, 'rig-2', { iracingConnected: false }, clock);
      assert.notCalled(store.setConnection);
      assert.notCalled(store.setSessionInfo);
    });

    it(`should call the store not at all when the payload is not JSON ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent('not json');

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setConnection);
    });

    it(`should call the store not at all when the status is unknown ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent(connectionPayload('Connecting'));

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setConnection);
    });

    it(`should call the store not at all when the timestamp is not a number ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent(
        JSON.stringify({ status: 'Connected', ts: '777', client_id: 'rig-1' }),
      );

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setConnection);
    });

    it(`should call the store not at all when the payload is JSON null ${TestTypes.ORCHESTRATION}`, () => {
      ingest.connectionEvent('null');

      assert.notCalled(store.recordClient);
      assert.notCalled(store.setConnection);
    });

    it(`should return the parsed event when a Connected event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.connectionEvent(connectionPayload('Connected', 'rig-1', 777))).to.deep.equal({
        status: 'Connected',
        ts: 777,
        client_id: 'rig-1',
      });
    });

    it(`should return the parsed event when a Disconnected event is accepted ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.connectionEvent(connectionPayload('Disconnected', 'rig-1', 888))).to.deep.equal(
        {
          status: 'Disconnected',
          ts: 888,
          client_id: 'rig-1',
        },
      );
    });

    it(`should return null when the payload is not JSON ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.connectionEvent('not json')).to.equal(null);
    });

    it(`should return null when the status is unknown ${TestTypes.ORCHESTRATION}`, () => {
      expect(ingest.connectionEvent(connectionPayload('Connecting'))).to.equal(null);
    });

    it(`should return null when another client is accepted ${TestTypes.ORCHESTRATION}`, () => {
      ingest.live(livePayload('rig-1'));

      expect(ingest.connectionEvent(connectionPayload('Disconnected', 'rig-2'))).to.equal(null);
    });
  });
});
