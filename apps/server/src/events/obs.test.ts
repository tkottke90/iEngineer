import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { Application } from 'express';
import type { WebSocket } from 'ws';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { WSHandlerFn, WSRequest } from '../entities/websocket-server.js';
import { createObsEvents } from './obs.js';

const VIEW = { clients: [], lastResult: null };
const SOCKET = {} as WebSocket;

describe('obs events', () => {
  let app: {
    obs: { viewFor: SinonStub; switchScene: SinonStub };
    channels: { subscribe: SinonStub; unsubscribe: SinonStub };
  };

  const handlers = () =>
    createObsEvents(app as unknown as Application).getEvents() as Map<string, WSHandlerFn>;
  const request = (user: { id: number } | undefined, details?: unknown) =>
    ({ user: async () => user, payload: { details } }) as unknown as WSRequest;

  beforeEach(() => {
    app = {
      obs: { viewFor: stub().returns(VIEW), switchScene: stub().resolves({ outcome: 'applied' }) },
      channels: { subscribe: stub(), unsubscribe: stub() },
    };
  });

  afterEach(() => restore());

  for (const name of ['subscribe', 'set']) {
    it(`should refuse ${name} without a user ${TestTypes.UNIT}`, async () => {
      const reply = await handlers().get(name)!.call(SOCKET, request(undefined, {}));
      expect(reply).to.include({ type: 'system:error:unauthorized' });
      assert.notCalled(app.channels.subscribe);
      assert.notCalled(app.obs.switchScene);
    });
  }

  it(`should join the user's own room, and leave it ${TestTypes.UNIT}`, async () => {
    const events = handlers();
    const reply = await events.get('subscribe')!.call(SOCKET, request({ id: 7 }));
    expect(reply).to.deep.equal({ details: VIEW });
    assert.calledOnceWithExactly(app.obs.viewFor, 7);
    assert.calledOnceWithExactly(app.channels.subscribe, 'obs:7', SOCKET);

    await events.get('unsubscribe')!.call(SOCKET, request({ id: 7 }));
    assert.calledOnceWithExactly(app.channels.unsubscribe, 'obs:7', SOCKET);
  });

  it(`should switch as the signed-in user, whatever the request says ${TestTypes.UNIT}`, async () => {
    const details = { clientId: 'c1', scene: 'Pit Lane', userId: 99 };
    const reply = await handlers()
      .get('set')!
      .call(SOCKET, request({ id: 7 }, details));
    expect(reply).to.deep.equal({ details: { outcome: 'applied' } });
    assert.calledOnceWithExactly(app.obs.switchScene, 7, details);
  });
});
