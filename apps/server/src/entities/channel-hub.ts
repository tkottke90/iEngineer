import type { WebSocket } from 'ws';
import { WebSocketEventMessageSchema, type WebsocketEvent } from '../types/websockets.js';
import { SocketSet } from './socket-set.js';

/**
 * Named feeds a socket opts into (`dashboard`, `explorer`, `race`): a publish goes only to that channel's subscribers.
 * A socket leaves every channel when it closes. Kept apart from `WebsocketGroup`, which carries the room's heartbeat
 * and groups sockets by member; both keep their sockets in `SocketSet`s.
 */
export class ChannelHub {
  private readonly channels = new Map<string, SocketSet>();

  subscribe(channel: string, ws: WebSocket): void {
    let sockets = this.channels.get(channel);
    if (!sockets) {
      const created = new SocketSet(() => {
        // A newer set may hold the name by the time an old one empties.
        if (this.channels.get(channel) === created) this.channels.delete(channel);
      });
      this.channels.set(channel, created);
      sockets = created;
    }
    sockets.add(ws);
  }

  unsubscribe(channel: string, ws: WebSocket): void {
    this.channels.get(channel)?.delete(ws);
  }

  /** Encodes the event once and sends it to each subscriber that is still open. */
  publish(channel: string, event: WebsocketEvent): void {
    const sockets = this.channels.get(channel);
    if (!sockets?.size) return;

    sockets.send(WebSocketEventMessageSchema.encode(event));
  }

  subscriberCount(channel: string): number {
    return this.channels.get(channel)?.size ?? 0;
  }
}
