import { NamespacedLogger } from '@tkottke90/logger';
import { WebSocket } from 'ws';

function getCleanTrace() {
  const obj = { stack: '' };
  // Excludes getCleanTrace from the resulting stack trace
  Error.captureStackTrace(obj, getCleanTrace);
  return obj.stack;
}

export class WebsocketGroup {
  private readonly aliveMap = new WeakMap<WebSocket, boolean>();
  private readonly group = new Map<string, Set<WebSocket>>();
  private readonly logger: NamespacedLogger;

  constructor(
    readonly name: string,
    logger: NamespacedLogger
  ) {
    this.logger = logger.createChildLogger(`websocket-group.${this.name}`);
  }

  add(id: string, ws: WebSocket) {
    // If the member is not in the group, add them
    if (!this.group.has(id)) {
      this.group.set(id, new Set());
    }

    // Add the socket to the group under the ID
    this.group.get(id)!.add(ws);
    this.aliveMap.set(ws, true);

    // However the connection ends (client disconnect, heartbeat termination, teardown), it leaves the group
    ws.once('close', () => this.dropSocket(id, ws));
  }

  broadcast(message: string) {
    const clients = Array.from(this.group.values());

    for (const sockets of clients) {
      this.sendMessage(sockets, message);
    }
  }

  heartbeat() {
    // Loop over each of the clients in the map
    this.group.forEach((client, id) => {
      // Get all the clients ws connections
      client.forEach(ws => {
        if (this.aliveMap.get(ws)) {
          // Ping the ones which are active
          this.aliveMap.set(ws, false);
          ws.ping();
        } else {
          // Terminate the ones that are not. ws emits 'close' for a terminated socket asynchronously, so drop it now
          // rather than ping it again on the next beat.
          ws.terminate();
          this.dropSocket(id, ws);
        }
      })
    });
  }

  isInGroup(id: string) {
    const sockets = this.group.get(id);

    return Boolean(sockets);
  }

  markAlive(ws: WebSocket) {
    this.aliveMap.set(ws, true)
  }

  /** Drops every socket under the id from the group. The connections stay open; closing them is the caller's call. */
  remove(id: string) {
    // Abort early when the id does not exist
    if (!this.isInGroup(id)) {
      this.logger.debug(`No clients are connected with that ID`, { clientId: id, trace: getCleanTrace() });
      return;
    }

    this.group.get(id)!.forEach((ws) => this.aliveMap.delete(ws));
    this.group.delete(id);
  }

  /** Closes every socket under the id with the code and reason; each leaves the group through its close handler. */
  close(id: string, code: number, reason: string) {
    const sockets = this.group.get(id);

    if (!sockets) {
      this.logger.debug(`No clients are connected with that ID`, { clientId: id, trace: getCleanTrace() });
      return;
    }

    [...sockets].forEach((ws) => ws.close(code, reason));
  }

  send(id: string, message: unknown) {
    const sockets = this.group.get(id);
    
    if (!sockets) {
      this.logger.warn(`No clients are connected with that ID`, { clientId: id, message, trace: getCleanTrace() });
      return;
    }

    const payload = JSON.stringify(message);
    this.sendMessage(sockets, payload);
  }

  /** Removes one socket from the id's set, and the id itself once it has no sockets left. */
  private dropSocket(id: string, ws: WebSocket) {
    const sockets = this.group.get(id);

    if (!sockets?.delete(ws)) return;

    this.aliveMap.delete(ws);

    if (sockets.size === 0) {
      this.group.delete(id);
    }
  }

  private sendMessage(sockets: Set<WebSocket>, message: string) {
    for (const client of sockets) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  }

  async [Symbol.asyncDispose]() {
    this.logger.debug('Tearing down websocket connections')

    // Terminate all connections
    this.group.forEach((client, id) => {
      client.forEach(ws => ws.terminate())

      this.group.delete(id);
    })
  }
}