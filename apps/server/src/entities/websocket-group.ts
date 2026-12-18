import { NamespacedLogger } from '@tkottke90/logger';
import type { WebSocket } from 'ws';
import { SocketSet } from './socket-set.js';

function getCleanTrace() {
  const obj = { stack: '' };
  // Excludes getCleanTrace from the resulting stack trace
  Error.captureStackTrace(obj, getCleanTrace);
  return obj.stack;
}

/** Every open socket, grouped by member id (a user's `sub`, or `anon:<uuid>`): the keep-alive and closing by member. */
export class WebsocketGroup {
  private readonly aliveMap = new WeakMap<WebSocket, boolean>();
  private readonly group = new Map<string, SocketSet>();
  private readonly logger: NamespacedLogger;

  constructor(
    readonly name: string,
    logger: NamespacedLogger,
  ) {
    this.logger = logger.createChildLogger(`websocket-group.${this.name}`);
  }

  add(id: string, ws: WebSocket) {
    let sockets = this.group.get(id);
    if (!sockets) {
      const created = new SocketSet(() => {
        // A newer set may hold the id by the time an old socket's late close empties this one.
        if (this.group.get(id) === created) this.group.delete(id);
      });
      this.group.set(id, created);
      sockets = created;
    }

    // However the connection ends (client disconnect, heartbeat termination, teardown), the set drops it
    sockets.add(ws);
    this.aliveMap.set(ws, true);
  }

  heartbeat() {
    for (const sockets of [...this.group.values()]) {
      for (const ws of [...sockets]) {
        if (this.aliveMap.get(ws)) {
          // Ping the ones which are active
          this.aliveMap.set(ws, false);
          ws.ping();
        } else {
          // Terminate the ones that are not. ws emits 'close' for a terminated socket asynchronously, so drop it now
          // rather than ping it again on the next beat.
          ws.terminate();
          this.aliveMap.delete(ws);
          sockets.delete(ws);
        }
      }
    }
  }

  isInGroup(id: string) {
    return this.group.has(id);
  }

  markAlive(ws: WebSocket) {
    this.aliveMap.set(ws, true);
  }

  /** Closes every socket under the id with the code and reason; each leaves the group through its close handler. */
  close(id: string, code: number, reason: string) {
    const sockets = this.group.get(id);
    if (!sockets) {
      this.logger.debug(`No clients are connected with that ID`, {
        clientId: id,
        trace: getCleanTrace(),
      });
      return;
    }

    [...sockets].forEach((ws) => ws.close(code, reason));
  }

  async [Symbol.asyncDispose]() {
    this.logger.debug('Tearing down websocket connections');

    // Terminate all connections
    this.group.forEach((sockets, id) => {
      for (const ws of sockets) ws.terminate();
      this.group.delete(id);
    });
  }
}
