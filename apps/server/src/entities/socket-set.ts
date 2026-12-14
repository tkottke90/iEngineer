import { WebSocket } from 'ws';

/**
 * A set of sockets that drops each one when its connection closes, and sends a message to the ones still open. The
 * bookkeeping `ChannelHub` (sockets by channel) and `WebsocketGroup` (sockets by user) share.
 */
export class SocketSet {
  private readonly sockets = new Set<WebSocket>();

  /** `onEmpty` runs when the last socket leaves, so an owner keyed by name can drop the entry. */
  constructor(private readonly onEmpty?: () => void) {}

  get size(): number {
    return this.sockets.size;
  }

  has(ws: WebSocket): boolean {
    return this.sockets.has(ws);
  }

  add(ws: WebSocket): void {
    if (this.sockets.has(ws)) return;
    this.sockets.add(ws);
    ws.once('close', () => this.delete(ws));
  }

  /** Returns false when the socket was not in the set. */
  delete(ws: WebSocket): boolean {
    if (!this.sockets.delete(ws)) return false;
    if (this.sockets.size === 0) this.onEmpty?.();
    return true;
  }

  /** Sends an already-encoded message to each socket that is still open. */
  send(message: string): void {
    for (const ws of this.sockets) {
      if (ws.readyState === WebSocket.OPEN) ws.send(message);
    }
  }

  [Symbol.iterator](): IterableIterator<WebSocket> {
    return this.sockets.values();
  }
}
