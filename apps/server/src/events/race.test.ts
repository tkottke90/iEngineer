import { expect } from 'chai';
import { assert, restore, stub } from 'sinon';
import type { WebSocket } from 'ws';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../../test/helpers/dashboard-app.js';
import type { WSRequest } from '../entities/websocket-server.js';
import type { UserDTO } from '../dto/users.dto.js';
import { createRaceEvents } from './race.js';

const USER = { id: 7, sub: 'user-sub' } as unknown as UserDTO;
const SOCKET = { readyState: 1 } as unknown as WebSocket;

function createRequest(event: string, user: UserDTO | undefined): WSRequest {
  return {
    reqId: 'b9a3b3c4-6a3f-4d61-9a0e-0d8e2f1c7a55',
    payload: { type: `race:${event}` },
    isBinary: false,
    config: {} as ConfigManager,
    logger: {} as NamespacedLogger,
    event: `race:${event}`,
    user: stub().resolves(user),
  };
}

function send(fixture: DashboardApp, event: string, user: UserDTO | undefined) {
  const handler = createRaceEvents(fixture.app).getEvents().get(event)!;
  return handler.call(SOCKET, createRequest(event, user));
}

describe('race events', () => {
  afterEach(() => {
    restore();
  });

  describe('subscribe', () => {
    it(`should refuse a signed-in user who may not watch the live session ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();
      fixture.liveGate.canWatch.resolves(false);

      const reply = await send(fixture, 'subscribe', USER);

      expect(reply).to.deep.equal({
        type: 'system:error:not_bound',
        message: 'No live session for you',
        details: { channel: 'race' },
      });
      assert.notCalled(fixture.channels.subscribe);
      assert.notCalled(fixture.liveGate.track);
    });

    it(`should remember the watcher's socket ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();

      await send(fixture, 'subscribe', USER);

      assert.calledOnceWithExactly(fixture.liveGate.track, USER, SOCKET);
    });

    it(`should refuse an anonymous socket ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();

      const reply = await send(fixture, 'subscribe', undefined);

      expect(reply).to.deep.equal({ type: 'system:error:unauthorized', message: 'Sign in to see the race' });
    });

    it(`should not subscribe an anonymous socket ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();

      await send(fixture, 'subscribe', undefined);

      assert.notCalled(fixture.channels.subscribe);
    });

    it(`should subscribe a signed-in socket to the race channel ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();

      await send(fixture, 'subscribe', USER);

      assert.calledOnceWithExactly(fixture.channels.subscribe, 'race', SOCKET);
    });

    it(`should reply with the current race state ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();

      const reply = await send(fixture, 'subscribe', USER);

      expect(reply).to.deep.equal({ details: { ...fixture.app.race.getSnapshot() } });
    });
  });

  describe('unsubscribe', () => {
    it(`should take the socket off the race channel ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();

      await send(fixture, 'unsubscribe', USER);

      assert.calledOnceWithExactly(fixture.channels.unsubscribe, 'race', SOCKET);
    });

    it(`should send no reply ${TestTypes.ORCHESTRATION}`, async () => {
      const fixture = createDashboardApp();

      expect(await send(fixture, 'unsubscribe', USER)).to.equal(undefined);
    });
  });
});
