import type { CameraActionResult, CameraSwitchRequest } from '@iracing-engineer/types';
import { useState } from 'preact/hooks';
import { socket, type SocketClient } from './socket';

/** A switch the server answered, or one that never got an answer. */
export type CameraSwitchResult =
  | { kind: 'result'; result: CameraActionResult }
  | { kind: 'no_reply' }
  | { kind: 'not_connected' };

type Requester = Pick<SocketClient, 'request'>;

/** Asks the server to switch the camera (`camera:set`); never throws. */
export async function requestSwitch(request: CameraSwitchRequest, client: Requester = socket): Promise<CameraSwitchResult> {
  try {
    return { kind: 'result', result: await client.request<CameraActionResult>('camera:set', request) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    return reason === 'not_connected' || reason === 'closed' ? { kind: 'not_connected' } : { kind: 'no_reply' };
  }
}

export interface CameraSwitch {
  /** The switch in flight, null when none. */
  pending: CameraSwitchRequest | null;
  /** The last switch's outcome, null before the first. */
  result: CameraSwitchResult | null;
  switchTo: (request: CameraSwitchRequest) => Promise<CameraSwitchResult>;
}

/** One camera switch at a time, with its outcome. */
export function useCameraSwitch(client: Requester = socket): CameraSwitch {
  const [pending, setPending] = useState<CameraSwitchRequest | null>(null);
  const [result, setResult] = useState<CameraSwitchResult | null>(null);

  const switchTo = async (request: CameraSwitchRequest) => {
    setPending(request);
    const outcome = await requestSwitch(request, client);
    setPending(null);
    setResult(outcome);
    return outcome;
  };

  return { pending, result, switchTo };
}
