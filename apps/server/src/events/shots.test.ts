import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { Application } from 'express';
import type { WebSocket } from 'ws';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { WSHandlerFn, WSRequest } from '../entities/websocket-server.js';
import { createShotEvents } from './shots.js';

const SOCKET = {} as WebSocket;

describe('shot events', () => {
  let app: {
    shots: Record<'view' | 'take' | 'back' | 'save' | 'delete' | 'setComputers', SinonStub>;
    channels: { subscribe: SinonStub; unsubscribe: SinonStub };
    liveViewers: { viewOf: SinonStub };
  };

  const handlers = () =>
    createShotEvents(app as unknown as Application).getEvents() as Map<string, WSHandlerFn>;
  const request = (user: { id: number } | undefined, details?: unknown) =>
    ({ user: async () => user, payload: { details } }) as unknown as WSRequest;
  const call = (name: string, user: { id: number } | undefined, details?: unknown) =>
    handlers().get(name)!.call(SOCKET, request(user, details));

  beforeEach(() => {
    app = {
      shots: {
        view: stub().resolves({ saved: [] }),
        take: stub().resolves({ obs: null, camera: null }),
        back: stub().resolves({ obs: null, camera: null }),
        save: stub().resolves({ ok: true }),
        delete: stub().resolves({ ok: true }),
        setComputers: stub().resolves({ ok: true }),
      },
      channels: { subscribe: stub(), unsubscribe: stub() },
      liveViewers: { viewOf: stub().returns(null) },
    };
  });

  afterEach(() => restore());

  for (const name of ['subscribe', 'take', 'back', 'save', 'delete', 'computers']) {
    it(`should refuse ${name} without a user ${TestTypes.UNIT}`, async () => {
      expect(await call(name, undefined, {})).to.include({ type: 'system:error:unauthorized' });
      for (const fn of Object.values(app.shots)) assert.notCalled(fn);
      assert.notCalled(app.channels.subscribe);
    });
  }

  it(`should join the user's own room ${TestTypes.UNIT}`, async () => {
    expect(await call('subscribe', { id: 7 })).to.deep.equal({ details: { saved: [] } });
    assert.calledOnceWithExactly(app.channels.subscribe, 'shots:7', SOCKET);
  });

  it(`should take with nothing to command while the socket views no car ${TestTypes.UNIT}`, async () => {
    const content = { obs: { scene: 'Pit' }, camera: null };
    await call('take', { id: 7 }, { content, userId: 99 });
    assert.calledOnceWithExactly(app.shots.take, 7, content, {
      allowed: [],
      race: { hero: null, field: {} },
      session: null,
    });
  });

  it(`should refuse a take it cannot read ${TestTypes.UNIT}`, async () => {
    expect(await call('take', { id: 7 }, { content: {} })).to.include({
      type: 'system:error:invalid-message',
    });
    assert.notCalled(app.shots.take);
  });
});
