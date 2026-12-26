import type {
  CameraActionResult,
  CameraSwitchRequest,
  UiSetRequest,
  UiSetResult,
} from '@iracing-engineer/types';
import { batch, signal, type ReadonlySignal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { socket, type SocketClient } from './socket';

/** A switch the server answered, or one that never got an answer. */
export type CameraSwitchResult =
  | { kind: 'result'; result: CameraActionResult }
  | { kind: 'no_reply' }
  | { kind: 'not_connected' };

type Requester = Pick<SocketClient, 'request'>;

/** Asks the server to switch the camera (`camera:set`); never throws. */
export async function requestSwitch(
  request: CameraSwitchRequest,
  client: Requester = socket,
): Promise<CameraSwitchResult> {
  try {
    return {
      kind: 'result',
      result: await client.request<CameraActionResult>('camera:set', request),
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    return reason === 'not_connected' || reason === 'closed'
      ? { kind: 'not_connected' }
      : { kind: 'no_reply' };
  }
}

/** Asks the server to show or hide iRacing's interface (`camera:ui`); never throws. */
export async function requestUi(
  request: UiSetRequest,
  client: Requester = socket,
): Promise<UiResult> {
  try {
    return { kind: 'result', result: await client.request<UiSetResult>('camera:ui', request) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    return reason === 'not_connected' || reason === 'closed'
      ? { kind: 'not_connected' }
      : { kind: 'no_reply' };
  }
}

export type UiResult =
  | { kind: 'result'; result: UiSetResult }
  | { kind: 'no_reply' }
  | { kind: 'not_connected' };

export interface CameraSwitch {
  /** The switch in flight, null when none. */
  pending: ReadonlySignal<CameraSwitchRequest | null>;
  /** The last switch's outcome, null before the first. */
  result: ReadonlySignal<CameraSwitchResult | null>;
  switchTo: (request: CameraSwitchRequest) => Promise<CameraSwitchResult>;
}

/** One camera switch at a time, with its outcome. */
export function createCameraSwitch(client: Requester = socket): CameraSwitch {
  const pending = signal<CameraSwitchRequest | null>(null);
  const result = signal<CameraSwitchResult | null>(null);
  return {
    pending,
    result,
    async switchTo(request) {
      // The previous outcome goes as the new request starts: a stale failure must not stand for this one.
      batch(() => {
        pending.value = request;
        result.value = null;
      });
      const outcome = await requestSwitch(request, client);
      batch(() => {
        pending.value = null;
        result.value = outcome;
      });
      return outcome;
    },
  };
}

export function useCameraSwitch(client: Requester = socket): CameraSwitch {
  return useMemo(() => createCameraSwitch(client), [client]);
}
