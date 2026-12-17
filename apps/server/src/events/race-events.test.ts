import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { WebSocket } from 'ws';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { RaceEvent, SessionState } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../../test/helpers/dashboard-app.js';
import type { WSRequest } from '../entities/websocket-server.js';
import type { UserDTO } from '../dto/users.dto.js';
import { createRaceEventsEvents } from './race-events.js';

const USER = { id: 7, sub: 'user-sub' } as unknown as UserDTO;
const SOCKET = { readyState: 1 } as unknown as WebSocket;
const RECENT: RaceEvent[] = [
  { type: 'competitor:pit_entry', sessionId: '77:0', sessionTime: 900, lapNumber: 4, lapDistPct: 0.97, payload: { carIdx: 4 } },
  { type: 'session:flag_yellow', sessionId: '77:0', sessionTime: 800, lapNumber: 3, lapDistPct: null, payload: {} },
];

function createRequest(event: string, user: UserDTO | undefined): WSRequest {
  return {
    reqId: 'b9a3b3c4-6a3f-4d61-9a0e-0d8e2f1c7a55',
    payload: { type: `events:${event}` },
    isBinary: false,
    config: {} as ConfigManager,
    logger: {} as NamespacedLogger,
    event: `events:${event}`,
    user: stub().resolves(user),
  };
}

describe('race events events', () => {
  let fixture: DashboardApp;
  let recent: SinonStub;

  beforeEach(() => {
    fixture = createDashboardApp();
    recent = stub().resolves(RECENT);
    Object.assign(fixture.app, { raceEvents: { recent } });
  });

  afterEach(() => {
    restore();
  });

  function send(event: string, user: UserDTO | undefined) {
    const handler = createRaceEventsEvents(fixture.app).getEvents().get(event)!;
    return handler.call(SOCKET, createRequest(event, user));
  }

  describe('subscribe', () => {
    it(`should refuse a signed-in user who may not watch the live session ${TestTypes.ORCHESTRATION}`, async () => {
      fixture.liveGate.canWatch.resolves(false);

      const reply = await send('subscribe', USER);

      expect(reply).to.deep.equal({
        type: 'system:error:not_bound',
        message: 'No live session for you',
        details: { channel: 'events' },
      });
      assert.notCalled(fixture.channels.subscribe);
    });

    it(`should refuse an anonymous socket ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send('subscribe', undefined);

      expect(reply).to.deep.equal({ type: 'system:error:unauthorized', message: 'Sign in to see race events' });
      assert.notCalled(fixture.channels.subscribe);
    });

    it(`should subscribe a signed-in socket to the events channel ${TestTypes.ORCHESTRATION}`, async () => {
      await send('subscribe', USER);

      assert.calledOnceWithExactly(fixture.channels.subscribe, 'events', SOCKET);
    });

    it(`should reply with the session's last 100 events ${TestTypes.ORCHESTRATION}`, async () => {
      fixture.app.race.setSession({ sessionId: '77:0' } as SessionState);

      const reply = await send('subscribe', USER);

      assert.calledOnceWithExactly(recent, '77:0', 100);
      expect(reply).to.deep.equal({ details: { sessionId: '77:0', events: RECENT } });
    });

    it(`should reply with no events and not read the ring without a session ${TestTypes.ORCHESTRATION}`, async () => {
      fixture.app.race.reset();

      const reply = await send('subscribe', USER);

      expect(reply).to.deep.equal({ details: { sessionId: null, events: [] } });
      assert.notCalled(recent);
    });
  });

  describe('unsubscribe', () => {
    it(`should take the socket off the events channel ${TestTypes.ORCHESTRATION}`, async () => {
      await send('unsubscribe', USER);

      assert.calledOnceWithExactly(fixture.channels.unsubscribe, 'events', SOCKET);
    });
  });
});
