import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { WebSocket } from 'ws';
import type { Application } from 'express';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { WSRequest } from '../entities/websocket-server.js';
import type { UserDTO } from '../dto/users.dto.js';
import type { LiveFeed } from '../utils/live-view.utils.js';
import { createLiveEvents, createLiveFeedEvents } from './live.js';

const USER = { id: 7, sub: 'user-sub', groups: [] } as unknown as UserDTO;
const SOCKET = { readyState: 1 } as unknown as WebSocket;
const VIEW = { sessionKey: '77:0', carIdx: 3 };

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

describe('live feed events', () => {
  let join: SinonStub;
  let leave: SinonStub;
  let select: SinonStub;
  let pickSchedule: SinonStub;
  let app: Application;

  beforeEach(() => {
    join = stub().resolves(VIEW);
    leave = stub();
    select = stub().resolves(undefined);
    pickSchedule = stub().resolves(undefined);
    // The explorer's snapshot needs nothing but the view, so it stands in for every feed's reply.
    app = { liveViewers: { join, leave, select, pickSchedule } } as unknown as Application;
  });

  afterEach(() => restore());

  function send(feed: LiveFeed, event: string, user: UserDTO | undefined) {
    const handler = createLiveFeedEvents(app, feed).getEvents().get(event)!;
    return handler.call(SOCKET, request(`${feed}:${event}`, user));
  }

  describe('subscribe', () => {
    it(`should refuse an anonymous caller ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await send('explore', 'subscribe', undefined)).to.deep.equal({
        type: 'system:error:unauthorized',
        message: 'Sign in to see live results',
      });
      assert.notCalled(join);
    });

    it(`should join the socket to the feed ${TestTypes.ORCHESTRATION}`, async () => {
      await send('explore', 'subscribe', USER);

      assert.calledOnceWithExactly(join, USER, SOCKET, 'explore');
    });

    it(`should reply with the view's snapshot ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await send('explore', 'subscribe', USER)).to.deep.equal({
        details: { liveSessionKey: '77:0' },
      });
    });

    it(`should park a caller with no view, naming the feed ${TestTypes.ORCHESTRATION}`, async () => {
      join.resolves(null);

      expect(await send('race', 'subscribe', USER)).to.deep.equal({
        type: 'system:error:not_bound',
        message: 'No live session for you',
        details: { channel: 'race' },
      });
    });
  });

  describe('unsubscribe', () => {
    it(`should take the socket off the feed ${TestTypes.ORCHESTRATION}`, async () => {
      await send('dashboard', 'unsubscribe', USER);

      assert.calledOnceWithExactly(leave, SOCKET, 'dashboard');
    });
  });

  describe('live:select', () => {
    /** `user` null is an anonymous caller. */
    function pick(details: unknown, user: UserDTO | null = USER) {
      const handler = createLiveEvents(app).getEvents().get('select')!;
      return handler.call(SOCKET, request('live:select', user ?? undefined, details));
    }

    it(`should pick the car for the socket ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await pick({ carIdx: 5 })).to.deep.equal({ details: { carIdx: 5 } });
      assert.calledOnceWithExactly(select, USER, SOCKET, 5);
    });

    it(`should answer the refusal LiveViewers gives ${TestTypes.ORCHESTRATION}`, async () => {
      const refusal = { type: 'system:error:forbidden', message: 'Only admins can pick a car' };
      select.resolves(refusal);

      expect(await pick({ carIdx: 5 })).to.equal(refusal);
    });

    it(`should refuse an anonymous caller ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await pick({ carIdx: 5 }, null)).to.include({ type: 'system:error:unauthorized' });
      assert.notCalled(select);
    });

    for (const details of [undefined, {}, { carIdx: -1 }, { carIdx: 1.5 }, { carIdx: '5' }]) {
      it(`should refuse ${JSON.stringify(details)} as invalid ${TestTypes.ORCHESTRATION}`, async () => {
        expect(await pick(details)).to.include({ type: 'system:error:invalid-message' });
        assert.notCalled(select);
      });
    }
  });

  describe('live:schedule', () => {
    /** `user` null is an anonymous caller. */
    function choose(details: unknown, user: UserDTO | null = USER) {
      const handler = createLiveEvents(app).getEvents().get('schedule')!;
      return handler.call(SOCKET, request('live:schedule', user ?? undefined, details));
    }

    it(`should show the schedule on the socket ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await choose({ scheduleId: 4 })).to.deep.equal({ details: { scheduleId: 4 } });
      assert.calledOnceWithExactly(pickSchedule, USER, SOCKET, 4);
    });

    it(`should answer the refusal LiveViewers gives, and refuse an anonymous caller ${TestTypes.ORCHESTRATION}`, async () => {
      const refusal = { type: 'system:error:forbidden', message: 'That is not one of yours' };
      pickSchedule.resolves(refusal);
      expect(await choose({ scheduleId: 4 })).to.equal(refusal);
      expect(await choose({ scheduleId: 4 }, null)).to.include({
        type: 'system:error:unauthorized',
      });
    });

    for (const details of [undefined, {}, { scheduleId: 0 }, { scheduleId: '4' }]) {
      it(`should refuse ${JSON.stringify(details)} as invalid ${TestTypes.ORCHESTRATION}`, async () => {
        expect(await choose(details)).to.include({ type: 'system:error:invalid-message' });
      });
    }
  });
});
