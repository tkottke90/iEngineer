import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { WebSocket } from 'ws';
import type { Application } from 'express';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { WSRequest } from '../entities/websocket-server.js';
import type { UserDTO } from '../dto/users.dto.js';
import { ScheduleError } from '../errors/schedule-error.js';
import { createScheduleEvents } from './schedule.js';

const USER = { id: 7, sub: 'user-sub', groups: [] } as unknown as UserDTO;
const SOCKET = { readyState: 1 } as unknown as WebSocket;

function request(type: string, user: UserDTO | undefined, details?: unknown): WSRequest {
  return {
    reqId: 'b9a3b3c4-6a3f-4d61-9a0e-0d8e2f1c7a55',
    payload: { type, details } as never,
    isBinary: false,
    config: {} as ConfigManager,
    logger: {} as NamespacedLogger,
    event: type,
    user: stub().resolves(user),
  };
}

describe('schedule events', () => {
  let get: SinonStub;
  let subscribe: SinonStub;
  let unsubscribe: SinonStub;
  let app: Application;

  beforeEach(() => {
    get = stub().resolves({ id: 4, lastGroupId: '31' });
    subscribe = stub();
    unsubscribe = stub();
    app = { schedules: { get }, channels: { subscribe, unsubscribe } } as unknown as Application;
  });

  afterEach(() => restore());

  function send(event: string, user: UserDTO | undefined, details?: unknown) {
    const handler = createScheduleEvents(app).getEvents().get(event)!;
    return handler.call(SOCKET, request(`schedule:${event}`, user, details));
  }

  it(`should join a member to the schedule's room and say how up to date it is ${TestTypes.ORCHESTRATION}`, async () => {
    expect(await send('subscribe', USER, { id: 4 })).to.deep.equal({
      details: { id: 4, lastGroupId: '31' },
    });
    assert.calledOnceWithExactly(get, 4, USER.id);
    assert.calledOnceWithExactly(subscribe, 'schedule:4', SOCKET);
  });

  it(`should refuse an anonymous caller ${TestTypes.ORCHESTRATION}`, async () => {
    expect(await send('subscribe', undefined, { id: 4 })).to.deep.equal({
      type: 'system:error:unauthorized',
      message: 'Sign in to follow a schedule',
    });
    assert.notCalled(subscribe);
  });

  it(`should answer a stranger not_found, never unauthorized ${TestTypes.ORCHESTRATION}`, async () => {
    get.rejects(new ScheduleError('not_found', 'No such schedule'));
    expect(await send('subscribe', USER, { id: 4 })).to.deep.equal({
      type: 'system:error:not_found',
      message: 'No such schedule',
      details: { channel: 'schedule', id: 4 },
    });
    assert.notCalled(subscribe);
  });

  it(`should refuse a subscribe without an id ${TestTypes.ORCHESTRATION}`, async () => {
    const reply = (await send('subscribe', USER, {})) as { type: string };
    expect(reply.type).to.equal('system:error:invalid-message');
    assert.notCalled(get);
  });

  it(`should leave the room ${TestTypes.ORCHESTRATION}`, async () => {
    await send('unsubscribe', USER, { id: 4 });
    assert.calledOnceWithExactly(unsubscribe, 'schedule:4', SOCKET);
  });
});
