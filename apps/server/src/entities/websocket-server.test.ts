import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import { BaseError } from '@tkottke90/js-errors';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { WebSocket } from 'ws';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { WebsocketEvent } from '../types/websockets.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { WebSocketRouter, type WSHandlerFn, type WSHandlerResult } from './websocket-server.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function createHandler() {
  return stub<Parameters<WSHandlerFn>, ReturnType<WSHandlerFn>>();
}

/**
 * The message listener is async: let the handler's promise and the reply
 * settle before asserting. Handlers here are stubs, so one macrotask is enough.
 */
function settle() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

/**
 * Stands in for a `ws` WebSocket: `register` only listens for `message` and
 * calls `send`, so an EventEmitter with a stubbed `send` covers the contract.
 */
function createFakeSocket() {
  const socket = new EventEmitter() as EventEmitter & { send: SinonStub };
  socket.send = stub();
  return socket;
}

function asWebSocket(socket: ReturnType<typeof createFakeSocket>) {
  return socket as unknown as WebSocket;
}

function toPayload(value: unknown) {
  return Buffer.from(JSON.stringify(value));
}

function sentMessage(socket: ReturnType<typeof createFakeSocket>) {
  return JSON.parse(socket.send.firstCall.args[0]);
}

describe('WebSocketRouter', () => {
  afterEach(() => {
    restore();
  });

  describe('#getEvents', () => {
    it(`should return an empty map when nothing is registered ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();

      const events = router.getEvents();

      expect(events).to.be.an.instanceOf(Map);
      expect(events.size).to.equal(0);
    });

    it(`should return the handler under its event name when a handler is registered ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const handler = createHandler();
      router.use('system:test', handler);

      const events = router.getEvents();

      expect(Array.from(events.keys())).to.deep.equal(['system:test']);
      expect(events.get('system:test')).to.equal(handler);
    });

    it(`should prefix nested events with the group name when a router is mounted ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const nestedRouter = new WebSocketRouter();
      const handler = createHandler();
      const nestedHandler = createHandler();
      router.use('system:test', handler);
      nestedRouter.use('set', nestedHandler);
      router.use('camera', nestedRouter);

      const events = router.getEvents();

      expect(Array.from(events.keys())).to.deep.equal(['system:test', 'camera:set']);
      expect(events.get('camera:set')).to.equal(nestedHandler);
    });

    it(`should join every group name when routers are nested more than one level deep ${TestTypes.UNIT}`, () => {
      const root = new WebSocketRouter();
      const camera = new WebSocketRouter();
      const focus = new WebSocketRouter();
      const handler = createHandler();
      focus.use('set', handler);
      camera.use('focus', focus);
      root.use('camera', camera);

      const events = root.getEvents();

      expect(Array.from(events.keys())).to.deep.equal(['camera:focus:set']);
      expect(events.get('camera:focus:set')).to.equal(handler);
    });

    it(`should contribute no events when a mounted router has none ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      router.use('camera', new WebSocketRouter());

      const events = router.getEvents();

      expect(events.size).to.equal(0);
    });

    it(`should include events added to a nested router after it was mounted ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const nestedRouter = new WebSocketRouter();
      const handler = createHandler();
      router.use('camera', nestedRouter);
      nestedRouter.use('set', handler);

      const events = router.getEvents();

      expect(events.get('camera:set')).to.equal(handler);
    });

    it(`should leave the router unchanged when the returned map is mutated ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      router.use('system:test', createHandler());

      const events = router.getEvents();
      events.delete('system:test');
      events.set('system:injected', createHandler());

      expect(Array.from(router.getEvents().keys())).to.deep.equal(['system:test']);
    });
  });

  describe('#use', () => {
    it(`should replace the previous handler when an event name is registered twice ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const first = createHandler();
      const second = createHandler();

      router.use('system:test', first);
      router.use('system:test', second);

      const events = router.getEvents();
      expect(events.size).to.equal(1);
      expect(events.get('system:test')).to.equal(second);
    });

    it(`should not register the group name itself as an event when a router is mounted ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const nestedRouter = new WebSocketRouter();
      nestedRouter.use('set', createHandler());

      router.use('camera', nestedRouter);

      expect(router.getEvents().has('camera')).to.be.false;
    });

    it(`should replace the previous router when a group name is mounted twice ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const first = new WebSocketRouter();
      const second = new WebSocketRouter();
      const handler = createHandler();
      first.use('set', createHandler());
      second.use('reset', handler);

      router.use('camera', first);
      router.use('camera', second);

      const events = router.getEvents();
      expect(Array.from(events.keys())).to.deep.equal(['camera:reset']);
      expect(events.get('camera:reset')).to.equal(handler);
    });

    it(`should add a router's events without a prefix when the router is passed alone ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const camera = new WebSocketRouter();
      const handler = createHandler();
      camera.use('camera:set', handler);

      router.use(camera);

      const events = router.getEvents();
      expect(Array.from(events.keys())).to.deep.equal(['camera:set']);
      expect(events.get('camera:set')).to.equal(handler);
    });

    it(`should combine the events of every router when several are passed alone ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const camera = new WebSocketRouter();
      const telemetry = new WebSocketRouter();
      camera.use('camera:set', createHandler());
      telemetry.use('telemetry:subscribe', createHandler());

      router.use(camera);
      router.use(telemetry);

      expect(Array.from(router.getEvents().keys())).to.deep.equal(['camera:set', 'telemetry:subscribe']);
    });

    it(`should keep a router's own prefixes when a router with nested routers is passed alone ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const camera = new WebSocketRouter();
      const focus = new WebSocketRouter();
      const handler = createHandler();
      focus.use('set', handler);
      camera.use('camera', focus);

      router.use(camera);

      expect(router.getEvents().get('camera:set')).to.equal(handler);
    });

    it(`should replace an existing handler when a router passed alone has an event of the same name ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const camera = new WebSocketRouter();
      const merged = createHandler();
      router.use('camera:set', createHandler());
      camera.use('camera:set', merged);

      router.use(camera);

      expect(router.getEvents().get('camera:set')).to.equal(merged);
    });

    it(`should replace a merged handler when a handler of the same name is registered afterwards ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const camera = new WebSocketRouter();
      const own = createHandler();
      camera.use('camera:set', createHandler());

      router.use(camera);
      router.use('camera:set', own);

      expect(router.getEvents().get('camera:set')).to.equal(own);
    });

    it(`should not include events added to a router after it was passed alone ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const camera = new WebSocketRouter();

      router.use(camera);
      camera.use('camera:set', createHandler());

      expect(router.getEvents().size).to.equal(0);
    });

    it(`should add a mounted router's events without a prefix when the prefix is an empty string ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const camera = new WebSocketRouter();
      const handler = createHandler();
      camera.use('camera:set', handler);

      router.use('', camera);

      expect(Array.from(router.getEvents().keys())).to.deep.equal(['camera:set']);
      expect(router.getEvents().get('camera:set')).to.equal(handler);
    });

    it(`should throw an invalid configuration error naming the event when no handler is given ${TestTypes.UNIT}`, () => {
      const router = new WebSocketRouter();
      const useUntyped = router.use.bind(router) as unknown as (event: string) => void;

      expect(() => useUntyped('camera:set'))
        .to.throw(BaseError, 'Invalid Configuration - You must provide an event router or handler')
        .with.property('metadata')
        .that.deep.equals({ event: 'camera:set' });
    });
  });

  describe('#register', () => {
    let router: WebSocketRouter;
    let socket: ReturnType<typeof createFakeSocket>;
    // Sentinels: the router only passes these through to handlers
    const config = { sentinel: 'config' } as unknown as ConfigManager;
    const logger = { sentinel: 'logger' } as unknown as NamespacedLogger;

    function connect() {
      router.register(asWebSocket(socket), config, logger);
    }

    beforeEach(() => {
      router = new WebSocketRouter();
      socket = createFakeSocket();
    });

    describe('dispatch', () => {
      it(`should call the matching handler once when the type is registered ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.calledOnce(handler);
      });

      it(`should give the handler the parsed event and its type when a message arrives ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:test', value: 1 }), false);
        await settle();

        expect(handler.firstCall.args[0]).to.deep.include({
          payload: { type: 'system:test', value: 1 },
          event: 'system:test',
          isBinary: false,
        });
      });

      it(`should mark the request as binary when the frame is binary ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), true);
        await settle();

        expect(handler.firstCall.args[0].isBinary).to.be.true;
      });

      it(`should give the handler the config and logger passed to register ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        expect(handler.firstCall.args[0].config).to.equal(config);
        expect(handler.firstCall.args[0].logger).to.equal(logger);
      });

      it(`should give the request a UUID reqId when a message arrives ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        expect(handler.firstCall.args[0].reqId).to.match(UUID_PATTERN);
      });

      it(`should give each request its own reqId when two messages arrive ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        expect(handler.firstCall.args[0].reqId).to.not.equal(handler.secondCall.args[0].reqId);
      });

      it(`should give the handler the request built by a subclass when constructReqObject is overridden ${TestTypes.ORCHESTRATION}`, async () => {
        class UserRouter extends WebSocketRouter {
          protected override constructReqObject(
            payload: WebsocketEvent,
            isBinary: boolean,
            config: ConfigManager,
            logger: NamespacedLogger,
          ) {
            return { ...super.constructReqObject(payload, isBinary, config, logger), userId: 'user-1' };
          }
        }
        const handler = createHandler();
        const userRouter = new UserRouter();
        userRouter.use('system:test', handler);
        userRouter.register(asWebSocket(socket), config, logger);

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        expect(handler.firstCall.args[0]).to.deep.include({ userId: 'user-1', event: 'system:test' });
      });

      it(`should bind the handler to the socket when it is invoked ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        expect(handler.firstCall.thisValue).to.equal(socket);
      });

      it(`should call only the matching handler when several are registered ${TestTypes.ORCHESTRATION}`, async () => {
        const matching = createHandler();
        const other = createHandler();
        router.use('system:test', matching);
        router.use('system:other', other);
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.calledOnce(matching);
        assert.notCalled(other);
      });

      it(`should call a nested router's handler with the full event name when the type uses the group prefix ${TestTypes.ORCHESTRATION}`, async () => {
        const nestedRouter = new WebSocketRouter();
        const handler = createHandler();
        nestedRouter.use('set', handler);
        router.use('camera', nestedRouter);
        connect();

        socket.emit('message', toPayload({ type: 'camera:set' }), false);
        await settle();

        assert.calledOnce(handler);
        expect(handler.firstCall.args[0].event).to.equal('camera:set');
      });

      it(`should call no handler when the message fails validation ${TestTypes.ORCHESTRATION}`, async () => {
        const handler = createHandler();
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ kind: 'system:test' }), false);
        await settle();

        assert.notCalled(handler);
      });

      it(`should keep dispatching later messages when a handler throws ${TestTypes.ORCHESTRATION}`, async () => {
        const failing = createHandler().throws(new Error('boom'));
        const handler = createHandler();
        router.use('system:fail', failing);
        router.use('system:test', handler);
        connect();

        socket.emit('message', toPayload({ type: 'system:fail' }), false);
        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.calledOnce(handler);
      });
    });

    // Contract: ws@8.23.2 `message` event (data: RawData, isBinary: boolean)
    // and `WebSocket#send`; validation messages from zod@4.6.7 `treeifyError`.
    describe('replies', () => {
      it(`should send no reply when the handler returns nothing ${TestTypes.EXTERNAL}`, async () => {
        router.use('system:test', createHandler());
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.notCalled(socket.send);
      });

      it(`should send the returned event unchanged when it has a type ${TestTypes.EXTERNAL}`, async () => {
        router.use('camera:set', createHandler().returns({
          type: 'camera:changed',
          message: 'Camera switched',
          details: { carIdx: 4 },
        }));
        connect();

        socket.emit('message', toPayload({ type: 'camera:set' }), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.deep.equal({
          type: 'camera:changed',
          message: 'Camera switched',
          details: { carIdx: 4 },
        });
      });

      it(`should type the reply as "<event>:reply" when the returned event has no type ${TestTypes.EXTERNAL}`, async () => {
        router.use('camera:set', createHandler().returns({ message: 'Camera switched' }));
        connect();

        socket.emit('message', toPayload({ type: 'camera:set' }), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({
          type: 'camera:set:reply',
          message: 'Camera switched',
        });
      });

      it(`should send a bare "<event>:reply" when the handler returns an empty object ${TestTypes.EXTERNAL}`, async () => {
        router.use('camera:set', createHandler().returns({}));
        connect();

        socket.emit('message', toPayload({ type: 'camera:set' }), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({ type: 'camera:set:reply' });
      });

      it(`should use the full prefixed name in the default reply type when the handler is nested ${TestTypes.EXTERNAL}`, async () => {
        const nestedRouter = new WebSocketRouter();
        nestedRouter.use('set', createHandler().returns({ message: 'ok' }));
        router.use('camera', nestedRouter);
        connect();

        socket.emit('message', toPayload({ type: 'camera:set' }), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({ type: 'camera:set:reply', message: 'ok' });
      });

      it(`should send the resolved event when an async handler resolves one ${TestTypes.EXTERNAL}`, async () => {
        router.use('camera:set', createHandler().resolves({ message: 'Camera switched' }));
        connect();

        socket.emit('message', toPayload({ type: 'camera:set' }), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({
          type: 'camera:set:reply',
          message: 'Camera switched',
        });
      });

      it(`should send no reply when an async handler resolves nothing ${TestTypes.EXTERNAL}`, async () => {
        router.use('camera:set', createHandler().resolves(undefined));
        connect();

        socket.emit('message', toPayload({ type: 'camera:set' }), false);
        await settle();

        assert.notCalled(socket.send);
      });
    });

    describe('errors', () => {
      it(`should send a not-found error naming the event when the type is not registered ${TestTypes.EXTERNAL}`, async () => {
        connect();

        socket.emit('message', toPayload({ type: 'system:unknown' }), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:not-found',
          message: 'This is not a registered event: system:unknown',
        });
      });

      it(`should send a not-found error when the type matches a group name but no event ${TestTypes.EXTERNAL}`, async () => {
        const nestedRouter = new WebSocketRouter();
        nestedRouter.use('set', createHandler());
        router.use('camera', nestedRouter);
        connect();

        socket.emit('message', toPayload({ type: 'camera' }), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:not-found',
          message: 'This is not a registered event: camera',
        });
      });

      it(`should send an invalid-message error when the type is missing ${TestTypes.EXTERNAL}`, async () => {
        connect();

        socket.emit('message', toPayload({ value: 1 }), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:invalid-message',
          message: 'Validation failed',
          details: {
            errors: [],
            properties: {
              type: { errors: ['Invalid input: expected string, received undefined'] },
            },
          },
        });
      });

      it(`should send an invalid-message error when the type is not a string ${TestTypes.EXTERNAL}`, async () => {
        connect();

        socket.emit('message', toPayload({ type: 7 }), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:invalid-message',
          message: 'Validation failed',
          details: {
            errors: [],
            properties: {
              type: { errors: ['Invalid input: expected string, received number'] },
            },
          },
        });
      });

      it(`should send an invalid-message error when the payload is a JSON array ${TestTypes.EXTERNAL}`, async () => {
        connect();

        socket.emit('message', toPayload([{ type: 'system:test' }]), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:invalid-message',
          message: 'Validation failed',
          details: { errors: ['Invalid input: expected object, received array'] },
        });
      });

      it(`should send an invalid-message error when the payload is JSON null ${TestTypes.EXTERNAL}`, async () => {
        connect();

        socket.emit('message', toPayload(null), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:invalid-message',
          message: 'Validation failed',
          details: { errors: ['Invalid input: expected object, received null'] },
        });
      });

      it(`should send an invalid-message error when the payload is not JSON ${TestTypes.EXTERNAL}`, async () => {
        connect();

        socket.emit('message', Buffer.from('not json'), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.include({
          type: 'system:error:invalid-message',
          message: 'Validation failed',
        });
      });

      it(`should send an invocation error with only the error message when the handler throws an Error ${TestTypes.EXTERNAL}`, async () => {
        router.use('system:test', createHandler().throws(new Error('boom')));
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:invocation-error',
          message: 'boom',
        });
      });

      it(`should leave the error metadata out of the reply when the handler throws a BaseError ${TestTypes.EXTERNAL}`, async () => {
        router.use(
          'system:test',
          createHandler().throws(new BaseError('camera offline', { carIdx: 4 })),
        );
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:invocation-error',
          message: 'camera offline',
        });
      });

      it(`should send an invocation error when an async handler rejects ${TestTypes.EXTERNAL}`, async () => {
        router.use('system:test', createHandler().rejects(new Error('timed out')));
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.deep.equal({
          type: 'system:error:invocation-error',
          message: 'timed out',
        });
      });

      it(`should send an invocation error instead of the reply when the handler returns an invalid event ${TestTypes.EXTERNAL}`, async () => {
        router.use(
          'system:test',
          createHandler().returns({ message: 5 } as unknown as WSHandlerResult),
        );
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.include({ type: 'system:error:invocation-error' });
      });

      it.skip(`should send an invocation error when the handler throws a non-Error value ${TestTypes.EXTERNAL}`, async () => {
        router.use('system:test', () => {
          throw 'boom';
        });
        connect();

        socket.emit('message', toPayload({ type: 'system:test' }), false);
        await settle();

        assert.calledOnce(socket.send);
        expect(sentMessage(socket)).to.include({
          type: 'system:error:invocation-error',
        });
      });
    });
  });
});
