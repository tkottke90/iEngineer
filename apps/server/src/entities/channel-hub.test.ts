import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import { assert, restore, spy, stub, type SinonStub } from 'sinon';
import { WebSocket } from 'ws';
import { TestTypes } from '../../test/helpers/test-types.js';
import { WebSocketEventMessageSchema } from '../types/websockets.js';
import { ChannelHub } from './channel-hub.js';

type FakeSocket = EventEmitter & { readyState: number; send: SinonStub };

/** The parts of a `ws` WebSocket the hub touches; `emit('close')` stands in for the connection ending. */
function createSocket(readyState: number = WebSocket.OPEN): FakeSocket {
  return Object.assign(new EventEmitter(), { readyState, send: stub() });
}

const asWebSocket = (socket: FakeSocket) => socket as unknown as WebSocket;

const UPDATE = { type: 'dashboard:update', details: { generatedAt: 1 } };
const ENCODED = JSON.stringify(UPDATE);

// Contract: ws@8.23.2 WebSocket `readyState`, `send` and the `close` event.
describe('ChannelHub', () => {
  let hub: ChannelHub;

  beforeEach(() => {
    hub = new ChannelHub();
  });

  afterEach(() => {
    restore();
  });

  describe('#publish', () => {
    it(`should send the encoded event to each subscriber of the channel ${TestTypes.EXTERNAL}`, () => {
      const first = createSocket();
      const second = createSocket();
      hub.subscribe('dashboard', asWebSocket(first));
      hub.subscribe('dashboard', asWebSocket(second));

      hub.publish('dashboard', UPDATE);

      assert.calledOnceWithExactly(first.send, ENCODED);
      assert.calledOnceWithExactly(second.send, ENCODED);
    });

    it(`should not send to a socket subscribed only to another channel ${TestTypes.EXTERNAL}`, () => {
      const other = createSocket();
      hub.subscribe('explorer', asWebSocket(other));

      hub.publish('dashboard', UPDATE);

      assert.notCalled(other.send);
    });

    it(`should skip a subscriber that is no longer open ${TestTypes.EXTERNAL}`, () => {
      const closing = createSocket(WebSocket.CLOSING);
      hub.subscribe('dashboard', asWebSocket(closing));

      hub.publish('dashboard', UPDATE);

      assert.notCalled(closing.send);
    });

    it(`should encode the event once however many subscribers there are ${TestTypes.UNIT}`, () => {
      const encode = spy(WebSocketEventMessageSchema, 'encode');
      hub.subscribe('dashboard', asWebSocket(createSocket()));
      hub.subscribe('dashboard', asWebSocket(createSocket()));

      hub.publish('dashboard', UPDATE);

      assert.calledOnce(encode);
    });

    it(`should do nothing when the channel has no subscribers ${TestTypes.UNIT}`, () => {
      expect(() => hub.publish('dashboard', UPDATE)).to.not.throw();
    });
  });

  describe('#subscribe', () => {
    it(`should count a socket once when it subscribes twice ${TestTypes.UNIT}`, () => {
      const socket = asWebSocket(createSocket());

      hub.subscribe('dashboard', socket);
      hub.subscribe('dashboard', socket);

      expect(hub.subscriberCount('dashboard')).to.equal(1);
    });

    it(`should send once to a socket that subscribed twice ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      hub.subscribe('dashboard', asWebSocket(socket));
      hub.subscribe('dashboard', asWebSocket(socket));

      hub.publish('dashboard', UPDATE);

      assert.calledOnce(socket.send);
    });
  });

  describe('#unsubscribe', () => {
    it(`should stop sending to the socket ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      hub.subscribe('dashboard', asWebSocket(socket));

      hub.unsubscribe('dashboard', asWebSocket(socket));
      hub.publish('dashboard', UPDATE);

      assert.notCalled(socket.send);
    });

    it(`should keep the socket on its other channels ${TestTypes.UNIT}`, () => {
      const socket = asWebSocket(createSocket());
      hub.subscribe('dashboard', socket);
      hub.subscribe('explorer', socket);

      hub.unsubscribe('dashboard', socket);

      expect(hub.subscriberCount('explorer')).to.equal(1);
    });

    it(`should do nothing for a socket that is not subscribed ${TestTypes.UNIT}`, () => {
      expect(() => hub.unsubscribe('dashboard', asWebSocket(createSocket()))).to.not.throw();
    });
  });

  describe('a closed socket', () => {
    it(`should leave every channel it was on ${TestTypes.UNIT}`, () => {
      const socket = createSocket();
      hub.subscribe('dashboard', asWebSocket(socket));
      hub.subscribe('explorer', asWebSocket(socket));

      socket.emit('close');

      expect(hub.subscriberCount('dashboard')).to.equal(0);
      expect(hub.subscriberCount('explorer')).to.equal(0);
    });

    it(`should not take other subscribers with it ${TestTypes.UNIT}`, () => {
      const closing = createSocket();
      hub.subscribe('dashboard', asWebSocket(closing));
      hub.subscribe('dashboard', asWebSocket(createSocket()));

      closing.emit('close');

      expect(hub.subscriberCount('dashboard')).to.equal(1);
    });
  });

  describe('#subscriberCount', () => {
    it(`should be 0 for a channel nobody joined ${TestTypes.UNIT}`, () => {
      expect(hub.subscriberCount('dashboard')).to.equal(0);
    });
  });
});
