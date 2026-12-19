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

      expect(group.isInGroup('client-1')).to.be.true;
      assert.notCalled(answered.terminate);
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
      group.heartbeat();

      expect(group.isInGroup('client-1')).to.be.true;
      assert.notCalled(closing.ping);
      assert.calledOnce(remaining.ping);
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
      // Two unanswered beats terminate and drop it; its close event arrives later
      group.heartbeat();
      group.heartbeat();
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
