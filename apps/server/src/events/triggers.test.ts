import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { Application } from 'express';
import type { WebSocket } from 'ws';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { WSHandlerFn, WSRequest } from '../entities/websocket-server.js';
import { createTriggerEvents } from './triggers.js';

const SOCKET = {} as WebSocket;
const USER = { id: 7, groups: [] };
const NAMES = ['view', 'arm', 'save', 'enable', 'move', 'delete', 'setDelay'] as const;

describe('trigger events', () => {
  let app: {
    triggers: Record<(typeof NAMES)[number], SinonStub>;
    triggerViewers: Map<number, object>;
    channels: { subscribe: SinonStub; unsubscribe: SinonStub };
  };

  const call = (name: string, user: typeof USER | undefined, details?: unknown) =>
    (createTriggerEvents(app as unknown as Application).getEvents() as Map<string, WSHandlerFn>)
      .get(name)!
      .call(SOCKET, { user: async () => user, payload: { details } } as unknown as WSRequest);

  beforeEach(() => {
    app = {
      triggers: Object.fromEntries(
        NAMES.map((name) => [name, stub().resolves({ ok: true })]),
      ) as (typeof app)['triggers'],
      triggerViewers: new Map(),
      channels: { subscribe: stub(), unsubscribe: stub() },
    };
  });

  afterEach(() => restore());

  for (const name of ['subscribe', 'arm', 'save', 'enable', 'move', 'delete', 'delay']) {
    it(`should refuse ${name} without a user ${TestTypes.UNIT}`, async () => {
      expect(await call(name, undefined, {})).to.include({ type: 'system:error:unauthorized' });
      for (const fn of Object.values(app.triggers)) assert.notCalled(fn);
    });
  }

  it(`should join the user's own room and remember who watches it ${TestTypes.UNIT}`, async () => {
    await call('subscribe', USER);
    assert.calledOnceWithExactly(app.channels.subscribe, 'triggers:7', SOCKET);
    expect(app.triggerViewers.get(7)).to.deep.equal(USER);
  });

  it(`should use the signed-in user, never one in the details ${TestTypes.UNIT}`, async () => {
    await call('delete', USER, { id: 3, userId: 99 });
    assert.calledOnceWithExactly(app.triggers.delete, 7, 3);
  });
});
