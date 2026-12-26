import type { ObsClientView, ObsView } from '@iracing-engineer/types';
import { computed, signal } from '@preact/signals';
import { socket as defaultSocket, type SocketClient } from '@/services/socket';

type Socket = Pick<SocketClient, 'subscribe'>;

/** The computer's name, or the start of the client's id while it has none to report. */
export const clientName = (c: ObsClientView) => c.setup?.computerName || c.clientId.slice(0, 8);

/** Why a configured client cannot switch scenes, and what to do about it; null when it can. */
export function obsProblem(target: ObsClientView): string | null {
  if (!target.online)
    return 'Your desktop client is not connected. Open it on the PC that runs OBS.';
  if (!target.state) return 'Your client is not reporting OBS. Update the desktop client.';
  switch (target.state.status) {
    case 'connected':
      return null;
    case 'auth_failed':
      return 'OBS refused the password. Check it in the desktop client’s settings.';
    case 'incompatible':
      return 'This OBS is too old: obs-websocket 5 is needed.';
    default:
      return 'The client can’t reach OBS. Check that OBS is running and its WebSocket server is on.';
  }
}

/** The user's OBS as the server sees it (Docs/Specs/obs-connection.md §4). */
export function createObsModel(socket: Socket = defaultSocket) {
  const view = signal<ObsView | null>(null);

  return {
    view,
    /** The clients with OBS control on. */
    configured: computed(() => view.value?.clients.filter((c) => c.setup !== null) ?? []),

    /** Follows the server's view until the returned function is called. */
    subscribe(): () => void {
      return socket.subscribe('obs', (details) => {
        const next = details as ObsView;
        if (Array.isArray(next?.clients)) view.value = next;
      });
    },
  };
}

export type ObsModel = ReturnType<typeof createObsModel>;
