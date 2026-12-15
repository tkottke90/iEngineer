import type { CameraActionResult } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { requestSwitch } from './camera.service';

const REQUEST = { targetClientId: 'rig', carNumber: '12', group: 9 };
const RESULT = { id: 'c1', targetClientId: 'rig', outcome: 'applied', reason: null, carNumber: '12', group: 9, camera: 0, at: 1 } as CameraActionResult;

describe('requestSwitch', () => {
  it('sends camera:set with the request and returns the server result', async () => {
    const request = vi.fn().mockResolvedValue(RESULT);
    await expect(requestSwitch(REQUEST, { request })).resolves.toEqual({ kind: 'result', result: RESULT });
    expect(request).toHaveBeenCalledWith('camera:set', REQUEST);
  });

  it.each(['not_connected', 'closed'])('is not connected when the request fails with %s', async (reason) => {
    const request = vi.fn().mockRejectedValue(new Error(reason));
    await expect(requestSwitch(REQUEST, { request })).resolves.toEqual({ kind: 'not_connected' });
  });

  it.each(['timeout', 'busy'])('is no reply when the request fails with %s', async (reason) => {
    const request = vi.fn().mockRejectedValue(new Error(reason));
    await expect(requestSwitch(REQUEST, { request })).resolves.toEqual({ kind: 'no_reply' });
  });
});
