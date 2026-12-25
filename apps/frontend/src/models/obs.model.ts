import type {
  ObsActionResult,
  ObsClientView,
  ObsSwitchRequest,
  ObsView,
} from '@iracing-engineer/types';
import { batch, computed, signal } from '@preact/signals';
import { socket as defaultSocket, type SocketClient } from '@/services/socket';

const PICKED_KEY = 'iengineer.obs.client';
/** The server waits 5 s for the client's ack. */
const REPLY_TIMEOUT_MS = 8_000;

type Socket = Pick<SocketClient, 'subscribe' | 'request'>;

/** A client with OBS control on: the ones the picker offers. */
const offersObs = (c: ObsClientView) => c.state !== null && c.state.status !== 'disabled';

/** The computer's name, or the start of the client's id while it has none to report. */
export const clientName = (c: ObsClientView) => c.state?.computerName || c.clientId.slice(0, 8);

/** Why the target cannot switch scenes, and what to do about it; null when it can. */
export function obsProblem(target: ObsClientView | null): string | null {
  if (!target) return 'No desktop client yet. Install it on the PC that runs OBS and sign in.';
  if (!target.online)
    return 'Your desktop client is not connected. Open it on the PC that runs OBS.';
  if (!target.state) return 'Your client is not reporting OBS. Update the desktop client.';
  switch (target.state.status) {
    case 'connected':
      return null;
    case 'disabled':
      return 'OBS control is off. Turn it on in the desktop client’s settings.';
    case 'auth_failed':
      return 'OBS refused the password. Check it in the desktop client’s settings.';
    case 'incompatible':
      return 'This OBS is too old: obs-websocket 5 is needed.';
    default:
      return 'The client can’t reach OBS. Check that OBS is running and its WebSocket server is on.';
  }
}

/** What a switch that did not apply says; null when it applied. */
export function switchFailure(result: ObsActionResult): string | null {
  if (result.outcome === 'applied') return null;
  if (result.outcome === 'timeout') return 'No answer from your client. Check what is on air.';
  return result.reason ?? 'OBS did not switch.';
}

/** The OBS page's state (Docs/Specs/obs-connection.md §4). What is on air comes only from the server's view. */
export function createObsModel(socket: Socket = defaultSocket, storage: Storage = localStorage) {
  const view = signal<ObsView | null>(null);
  const picked = signal<string | null>(storage.getItem(PICKED_KEY));
  /** The user's choices for the next switch; null keeps what OBS has selected. */
  const transition = signal<string | null>(null);
  const duration = signal('');
  const pending = signal<string | null>(null);
  const failure = signal<string | null>(null);

  const offered = computed(() => view.value?.clients.filter(offersObs) ?? []);
  const target = computed<ObsClientView | null>(() => {
    const clients = view.value?.clients ?? [];
    const pool = offered.value.length ? offered.value : clients.filter((c) => c.online);
    return pool.find((c) => c.clientId === picked.value) ?? pool[0] ?? clients[0] ?? null;
  });

  return {
    view,
    offered,
    target,
    transition,
    duration,
    pending,
    failure,

    /** Follows the server's view until the returned function is called. */
    subscribe(): () => void {
      return socket.subscribe('obs', (details) => {
        const next = details as ObsView;
        if (Array.isArray(next?.clients)) view.value = next;
      });
    },

    pickClient(clientId: string): void {
      storage.setItem(PICKED_KEY, clientId);
      batch(() => {
        picked.value = clientId;
        transition.value = null;
        failure.value = null;
      });
    },

    async switchTo(scene: string): Promise<void> {
      const client = target.peek();
      if (!client || pending.peek() !== null) return;
      const chosen = transition.peek();
      const millis = duration.peek().trim();
      const request: ObsSwitchRequest = {
        clientId: client.clientId,
        scene,
        ...(chosen !== null ? { transition: chosen } : {}),
        ...(millis !== '' ? { durationMs: Number(millis) } : {}),
      };
      batch(() => {
        pending.value = scene;
        failure.value = null;
      });
      let problem: string | null;
      try {
        const result = await socket.request<ObsActionResult>('obs:set', request, REPLY_TIMEOUT_MS);
        problem = switchFailure(result);
      } catch {
        problem = 'The server did not answer. Check what is on air.';
      }
      batch(() => {
        pending.value = null;
        failure.value = problem;
        // OBS now has the chosen transition and duration selected, so its report stands for them.
        if (problem === null) {
          transition.value = null;
          duration.value = '';
        }
      });
    },
  };
}

export type ObsModel = ReturnType<typeof createObsModel>;
