import { WebSocket } from 'ws';
import { WebSocketEventMessageSchema, type WebsocketEvent } from '../types/websockets.js';

/**
 * Named feeds a socket opts into (`dashboard`, later `explorer`): a publish goes only to that channel's subscribers.
 * A socket leaves every channel when it closes. Kept apart from `WebsocketGroup`, which carries the room's heartbeat
 * and groups sockets by member; a channel only needs the set of sockets on it.
 */
export class ChannelHub {
  private readonly channels = new Map<string, Set<WebSocket>>();
  private readonly watched = new WeakSet<WebSocket>();

  subscribe(channel: string, ws: WebSocket): void {
    let sockets = this.channels.get(channel);
    if (!sockets) {
      sockets = new Set();
      this.channels.set(channel, sockets);
    }
    sockets.add(ws);

    if (!this.watched.has(ws)) {
      this.watched.add(ws);
      ws.once('close', () => this.leaveAll(ws));
    }
  }

  unsubscribe(channel: string, ws: WebSocket): void {
    const sockets = this.channels.get(channel);
    if (!sockets?.delete(ws)) return;
    if (sockets.size === 0) this.channels.delete(channel);
  }

  /** Encodes the event once and sends it to each subscriber that is still open. */
  publish(channel: string, event: WebsocketEvent): void {
    const sockets = this.channels.get(channel);
    if (!sockets?.size) return;

    const message = WebSocketEventMessageSchema.encode(event);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) ws.send(message);
    }
  }

  subscriberCount(channel: string): number {
    return this.channels.get(channel)?.size ?? 0;
  }

  private leaveAll(ws: WebSocket): void {
    for (const channel of [...this.channels.keys()]) this.unsubscribe(channel, ws);
  }
}
