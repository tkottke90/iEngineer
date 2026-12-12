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
  }

  broadcast(message: string) {
    const clients = Array.from(this.group.values());

    for (const sockets of clients) {
      this.sendMessage(sockets, message);
    }
  }

  heartbeat() {
    // Loop over each of the clients in the map
    this.group.forEach(client => {
      // Get all the clients ws connections
      client.forEach(ws => {
        if (this.aliveMap.has(ws)) {
          // Ping the ones which are active
          this.aliveMap.set(ws, false);
          ws.ping();
        } else {
          // Terminate the ones that are not
          ws.terminate();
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

  remove(id: string) {
    // Abort early when the id does not exist
    if (!this.isInGroup(id)) {
      this.logger.debug(`No clients are connected with that ID`, { clientId: id, trace: getCleanTrace() });
      return;
    }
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