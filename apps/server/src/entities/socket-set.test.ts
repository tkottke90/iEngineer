import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { WebSocket } from 'ws';
import { TestTypes } from '../../test/helpers/test-types.js';
import { SocketSet } from './socket-set.js';

type FakeSocket = EventEmitter & { readyState: number; send: SinonStub };

/** The parts of a `ws` WebSocket the set touches; `emit('close')` stands in for the connection ending. */
function createSocket(readyState: number = WebSocket.OPEN): FakeSocket {
  return Object.assign(new EventEmitter(), { readyState, send: stub() });
}

const asWebSocket = (socket: FakeSocket) => socket as unknown as WebSocket;

// Contract: ws@8.23.2 WebSocket `readyState` constants, `send` and the `close` event.
describe('SocketSet', () => {
  afterEach(() => {
    restore();
  });

  describe('#add', () => {
    it(`should hold the socket when it is added ${TestTypes.EXTERNAL}`, () => {
      const set = new SocketSet();
      const socket = asWebSocket(createSocket());

      set.add(socket);

      expect(set.has(socket)).to.be.true;
      expect(set.size).to.equal(1);
    });

    it(`should count a socket added twice once ${TestTypes.EXTERNAL}`, () => {
      const set = new SocketSet();
      const socket = asWebSocket(createSocket());

      set.add(socket);
      set.add(socket);

      expect(set.size).to.equal(1);
    });
  });

  describe('when a socket closes', () => {
    it(`should drop the socket ${TestTypes.EXTERNAL}`, () => {
      const set = new SocketSet();
      const socket = createSocket();
      set.add(asWebSocket(socket));

      socket.emit('close');

      expect(set.has(asWebSocket(socket))).to.be.false;
    });

    it(`should call onEmpty when its last socket closes ${TestTypes.EXTERNAL}`, () => {
      const onEmpty = stub();
      const set = new SocketSet(onEmpty);
      const socket = createSocket();
      set.add(asWebSocket(socket));

      socket.emit('close');

      assert.calledOnce(onEmpty);
    });

    it(`should not call onEmpty while other sockets remain ${TestTypes.EXTERNAL}`, () => {
      const onEmpty = stub();
      const set = new SocketSet(onEmpty);
      const closing = createSocket();
      set.add(asWebSocket(closing));
      set.add(asWebSocket(createSocket()));

      closing.emit('close');

      assert.notCalled(onEmpty);
    });

    it(`should not call onEmpty again when an already deleted socket closes ${TestTypes.EXTERNAL}`, () => {
      const onEmpty = stub();
      const set = new SocketSet(onEmpty);
      const socket = createSocket();
      set.add(asWebSocket(socket));
      set.delete(asWebSocket(socket));

      socket.emit('close');

      assert.calledOnce(onEmpty);
    });
  });

  describe('#delete', () => {
    it(`should return true when the socket was in the set ${TestTypes.EXTERNAL}`, () => {
      const set = new SocketSet();
      const socket = asWebSocket(createSocket());
      set.add(socket);

      expect(set.delete(socket)).to.be.true;
    });

    it(`should return false when the socket was not in the set ${TestTypes.EXTERNAL}`, () => {
      expect(new SocketSet().delete(asWebSocket(createSocket()))).to.be.false;
    });
  });

  describe('#send', () => {
    it(`should send the message unchanged to every open socket ${TestTypes.EXTERNAL}`, () => {
      const set = new SocketSet();
      const first = createSocket();
      const second = createSocket();
      set.add(asWebSocket(first));
      set.add(asWebSocket(second));

      set.send('{"type":"race:update"}');

      assert.calledOnceWithExactly(first.send, '{"type":"race:update"}');
      assert.calledOnceWithExactly(second.send, '{"type":"race:update"}');
    });

    const notOpen: Array<[string, number]> = [
      ['CONNECTING', WebSocket.CONNECTING],
      ['CLOSING', WebSocket.CLOSING],
      ['CLOSED', WebSocket.CLOSED],
    ];

    notOpen.forEach(([label, readyState]) => {
      it(`should skip a socket that is ${label} ${TestTypes.EXTERNAL}`, () => {
        const set = new SocketSet();
        const socket = createSocket(readyState);
        set.add(asWebSocket(socket));

        set.send('{"type":"race:update"}');

        assert.notCalled(socket.send);
      });
    });

    it(`should not throw when the set is empty ${TestTypes.EXTERNAL}`, () => {
      expect(() => new SocketSet().send('{"type":"race:update"}')).to.not.throw();
    });
  });
});
