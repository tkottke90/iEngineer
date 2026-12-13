import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import type { NamespacedLogger } from '@tkottke90/logger';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { WebSocket } from 'ws';
import { TestTypes } from '../../test/helpers/test-types.js';
import { WebsocketGroup } from './websocket-group.js';

type FakeSocket = EventEmitter & {
  readyState: number;
  send: SinonStub;
  ping: SinonStub;
  terminate: SinonStub;
  close: SinonStub;
};

/** The parts of a `ws` WebSocket the group touches; `emit('close')` stands in for the connection ending. */
function createSocket(readyState: number = WebSocket.OPEN): FakeSocket {
  return Object.assign(new EventEmitter(), {
    readyState,
    send: stub(),
    ping: stub(),
    terminate: stub(),
    close: stub(),
  });
}

function asWebSocket(socket: FakeSocket) {
  return socket as unknown as WebSocket;
}

// Contract: ws@8.23.2 WebSocket `readyState` constants, `send`, `ping`, `terminate` and the `close` event.
describe('WebsocketGroup', () => {
  let group: WebsocketGroup;

  beforeEach(() => {
    const logger = { createChildLogger: stub().returns({ debug: stub(), warn: stub() }) };
    group = new WebsocketGroup('events', logger as unknown as NamespacedLogger);
  });

  afterEach(() => {
    restore();
  });

  describe('#isInGroup', () => {
    it(`should return false when nothing was added under the id ${TestTypes.UNIT}`, () => {
      expect(group.isInGroup('client-1')).to.be.false;
    });

    it(`should return true when a socket was added under the id ${TestTypes.UNIT}`, () => {
      group.add('client-1', asWebSocket(createSocket()));

      expect(group.isInGroup('client-1')).to.be.true;
    });
  });

  describe('#send', () => {
    it(`should send the message as JSON to the id's socket ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      group.send('client-1', { type: 'camera:changed', details: { carIdx: 4 } });

      assert.calledOnceWithExactly(socket.send, '{"type":"camera:changed","details":{"carIdx":4}}');
    });

    it(`should send to every socket added under the id ${TestTypes.EXTERNAL}`, () => {
      const first = createSocket();
      const second = createSocket();
      group.add('client-1', asWebSocket(first));
      group.add('client-1', asWebSocket(second));

      group.send('client-1', { type: 'ping' });

      assert.calledOnce(first.send);
      assert.calledOnce(second.send);
    });

    it(`should not send to sockets under other ids ${TestTypes.EXTERNAL}`, () => {
      const other = createSocket();
      group.add('client-1', asWebSocket(createSocket()));
      group.add('client-2', asWebSocket(other));

      group.send('client-1', { type: 'ping' });

      assert.notCalled(other.send);
    });

    it(`should send nothing and not throw when the id is unknown ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      expect(() => group.send('client-9', { type: 'ping' })).to.not.throw();
      assert.notCalled(socket.send);
    });

    const notOpen: Array<[string, number]> = [
      ['CONNECTING', WebSocket.CONNECTING],
      ['CLOSING', WebSocket.CLOSING],
      ['CLOSED', WebSocket.CLOSED],
    ];

    notOpen.forEach(([label, readyState]) => {
      it(`should skip a socket that is ${label} ${TestTypes.EXTERNAL}`, () => {
        const socket = createSocket(readyState);
        group.add('client-1', asWebSocket(socket));

        group.send('client-1', { type: 'ping' });

        assert.notCalled(socket.send);
      });
    });
  });

  describe('#broadcast', () => {
    it(`should send the message unchanged to the sockets of every id ${TestTypes.EXTERNAL}`, () => {
      const first = createSocket();
      const second = createSocket();
      group.add('client-1', asWebSocket(first));
      group.add('client-2', asWebSocket(second));

      group.broadcast('{"type":"session:started"}');

      assert.calledOnceWithExactly(first.send, '{"type":"session:started"}');
      assert.calledOnceWithExactly(second.send, '{"type":"session:started"}');
    });

    it(`should skip sockets that are not open ${TestTypes.EXTERNAL}`, () => {
      const open = createSocket();
      const closed = createSocket(WebSocket.CLOSED);
      group.add('client-1', asWebSocket(open));
      group.add('client-2', asWebSocket(closed));

      group.broadcast('{"type":"session:started"}');

      assert.calledOnce(open.send);
      assert.notCalled(closed.send);
    });

    it(`should not throw when the group is empty ${TestTypes.EXTERNAL}`, () => {
      expect(() => group.broadcast('{"type":"session:started"}')).to.not.throw();
    });
  });

  describe('#heartbeat', () => {
    it(`should ping a socket that was just added ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      group.heartbeat();

      assert.calledOnce(socket.ping);
      assert.notCalled(socket.terminate);
    });

    it(`should terminate a socket that did not answer the previous ping ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      group.heartbeat();
      group.heartbeat();

      assert.calledOnce(socket.terminate);
    });

    it(`should ping again instead of terminating when the socket was marked alive between beats ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      group.heartbeat();
      group.markAlive(asWebSocket(socket));
      group.heartbeat();

      assert.calledTwice(socket.ping);
      assert.notCalled(socket.terminate);
    });

    it(`should only terminate the sockets that did not answer ${TestTypes.EXTERNAL}`, () => {
      const answered = createSocket();
      const silent = createSocket();
      group.add('client-1', asWebSocket(answered));
      group.add('client-2', asWebSocket(silent));

      group.heartbeat();
      group.markAlive(asWebSocket(answered));
      group.heartbeat();

      assert.notCalled(answered.terminate);
      assert.calledOnce(silent.terminate);
    });
    it(`should drop a terminated socket from the group ${TestTypes.EXTERNAL}`, () => {
      group.add('client-1', asWebSocket(createSocket()));

      group.heartbeat();
      group.heartbeat();

      expect(group.isInGroup('client-1')).to.be.false;
    });

    it(`should not ping or terminate a dropped socket on later beats ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      group.heartbeat();
      group.heartbeat();
      group.heartbeat();

      assert.calledOnce(socket.ping);
      assert.calledOnce(socket.terminate);
    });

    it(`should keep the id while it still has a socket that answered ${TestTypes.EXTERNAL}`, () => {
      const answered = createSocket();
      group.add('client-1', asWebSocket(answered));
      group.add('client-1', asWebSocket(createSocket()));

      group.heartbeat();
      group.markAlive(asWebSocket(answered));
      group.heartbeat();
      group.broadcast('{"type":"session:started"}');

      expect(group.isInGroup('client-1')).to.be.true;
      assert.calledOnce(answered.send);
    });
  });

  describe('when a socket closes', () => {
    it(`should drop the id once its only socket closes ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      socket.emit('close');

      expect(group.isInGroup('client-1')).to.be.false;
    });

    it(`should keep the id while it has other sockets ${TestTypes.EXTERNAL}`, () => {
      const closing = createSocket();
      const remaining = createSocket();
      group.add('client-1', asWebSocket(closing));
      group.add('client-1', asWebSocket(remaining));

      closing.emit('close');
      group.send('client-1', { type: 'ping' });

      expect(group.isInGroup('client-1')).to.be.true;
      assert.notCalled(closing.send);
      assert.calledOnce(remaining.send);
    });

    it(`should no longer ping a socket that closed ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      socket.emit('close');
      group.heartbeat();

      assert.notCalled(socket.ping);
    });

    it(`should not drop a newer socket under the same id when an old one closes late ${TestTypes.EXTERNAL}`, () => {
      const old = createSocket();
      const newer = createSocket();
      group.add('client-1', asWebSocket(old));
      group.remove('client-1');
      group.add('client-1', asWebSocket(newer));

      old.emit('close');

      expect(group.isInGroup('client-1')).to.be.true;
    });

    it(`should not throw when a socket already dropped by the heartbeat emits close ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));
      group.heartbeat();
      group.heartbeat();

      expect(() => socket.emit('close')).to.not.throw();
    });
  });

  describe('#close', () => {
    it(`should close every socket under the id with the code and reason ${TestTypes.EXTERNAL}`, () => {
      const first = createSocket();
      const second = createSocket();
      group.add('user-sub', asWebSocket(first));
      group.add('user-sub', asWebSocket(second));

      group.close('user-sub', 4001, 'Logged out');

      assert.calledOnceWithExactly(first.close, 4001, 'Logged out');
      assert.calledOnceWithExactly(second.close, 4001, 'Logged out');
    });

    it(`should leave sockets under other ids open ${TestTypes.EXTERNAL}`, () => {
      const mine = createSocket();
      const theirs = createSocket();
      group.add('user-sub', asWebSocket(mine));
      group.add('other-sub', asWebSocket(theirs));

      group.close('user-sub', 4001, 'Logged out');

      assert.notCalled(theirs.close);
    });

    it(`should do nothing when no socket is under the id ${TestTypes.EXTERNAL}`, () => {
      expect(() => group.close('nobody', 4001, 'Logged out')).to.not.throw();
    });
  });

  describe('#remove', () => {
    it(`should drop the id from the group ${TestTypes.UNIT}`, () => {
      group.add('client-1', asWebSocket(createSocket()));

      group.remove('client-1');

      expect(group.isInGroup('client-1')).to.be.false;
    });

    it(`should stop broadcasts reaching every socket under the id ${TestTypes.EXTERNAL}`, () => {
      const first = createSocket();
      const second = createSocket();
      group.add('client-1', asWebSocket(first));
      group.add('client-1', asWebSocket(second));

      group.remove('client-1');
      group.broadcast('{"type":"session:started"}');

      assert.notCalled(first.send);
      assert.notCalled(second.send);
    });

    it(`should leave the connections open ${TestTypes.EXTERNAL}`, () => {
      const socket = createSocket();
      group.add('client-1', asWebSocket(socket));

      group.remove('client-1');

      assert.notCalled(socket.terminate);
    });

    it(`should leave other ids in the group ${TestTypes.UNIT}`, () => {
      group.add('client-1', asWebSocket(createSocket()));
      group.add('client-2', asWebSocket(createSocket()));

      group.remove('client-1');

      expect(group.isInGroup('client-2')).to.be.true;
    });

    it(`should not throw when the id is unknown ${TestTypes.UNIT}`, () => {
      expect(() => group.remove('client-9')).to.not.throw();
    });
  });

  describe('[Symbol.asyncDispose]', () => {
    it(`should terminate every socket ${TestTypes.EXTERNAL}`, async () => {
      const first = createSocket();
      const second = createSocket();
      group.add('client-1', asWebSocket(first));
      group.add('client-2', asWebSocket(second));

      await group[Symbol.asyncDispose]();

      assert.calledOnce(first.terminate);
      assert.calledOnce(second.terminate);
    });

    it(`should empty the group ${TestTypes.EXTERNAL}`, async () => {
      group.add('client-1', asWebSocket(createSocket()));

      await group[Symbol.asyncDispose]();

      expect(group.isInGroup('client-1')).to.be.false;
    });
  });
});
