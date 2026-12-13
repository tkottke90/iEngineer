import { expect } from 'chai';
import type { Application } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { WebSocket } from 'ws';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { WSRequest } from '../entities/websocket-server.js';
import type { UserDTO } from '../dto/users.dto.js';
import { createExplorerEvents } from './explorer.js';

const USER = { id: 7, sub: 'user-sub' } as unknown as UserDTO;
const SOCKET = { readyState: 1 } as unknown as WebSocket;

function createRequest(event: string, user: UserDTO | undefined): WSRequest {
  return {
    reqId: 'b9a3b3c4-6a3f-4d61-9a0e-0d8e2f1c7a55',
    payload: { type: `explorer:${event}` },
    isBinary: false,
    config: {} as ConfigManager,
    logger: {} as NamespacedLogger,
    event: `explorer:${event}`,
    user: stub().resolves(user),
  };
}

describe('explorer events', () => {
  let channels: { subscribe: SinonStub; unsubscribe: SinonStub };
  let app: Application;

  const send = (event: string, user: UserDTO | undefined) =>
    createExplorerEvents(app).getEvents().get(event)!.call(SOCKET, createRequest(event, user));

  beforeEach(() => {
    channels = { subscribe: stub(), unsubscribe: stub() };
    app = { channels, telemetry: { sessionKey: '77:0' } } as unknown as Application;
  });

  afterEach(() => {
    restore();
  });

  describe('subscribe', () => {
    it(`should refuse an anonymous socket ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await send('subscribe', undefined)).to.deep.equal({
        type: 'system:error:unauthorized',
        message: 'Sign in to see the explorer',
      });
    });

    it(`should not subscribe an anonymous socket ${TestTypes.ORCHESTRATION}`, async () => {
      await send('subscribe', undefined);

      assert.notCalled(channels.subscribe);
    });

    it(`should subscribe a signed-in socket to the explorer channel ${TestTypes.ORCHESTRATION}`, async () => {
      await send('subscribe', USER);

      assert.calledOnceWithExactly(channels.subscribe, 'explorer', SOCKET);
    });

    it(`should reply with the live session key ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await send('subscribe', USER)).to.deep.equal({ details: { liveSessionKey: '77:0' } });
    });
  });

  describe('unsubscribe', () => {
    it(`should take the socket off the explorer channel ${TestTypes.ORCHESTRATION}`, async () => {
      await send('unsubscribe', USER);

      assert.calledOnceWithExactly(channels.unsubscribe, 'explorer', SOCKET);
    });

    it(`should send no reply ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await send('unsubscribe', USER)).to.equal(undefined);
    });
  });
});
