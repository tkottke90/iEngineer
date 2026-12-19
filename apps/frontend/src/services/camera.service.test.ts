import type { CameraActionResult } from '@iracing-engineer/types';
import { effect } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import { createCameraSwitch, requestSwitch } from './camera.service';

const REQUEST = { targetClientId: 'rig', carNumber: '12', group: 9 };
const RESULT = {
  id: 'c1',
  targetClientId: 'rig',
  outcome: 'applied',
  reason: null,
  carNumber: '12',
  group: 9,
  camera: 0,
  at: 1,
} as CameraActionResult;

describe('requestSwitch', () => {
  it('sends camera:set with the request and returns the server result', async () => {
    const request = vi.fn().mockResolvedValue(RESULT);
    await expect(requestSwitch(REQUEST, { request })).resolves.toEqual({
      kind: 'result',
      result: RESULT,
    });
    expect(request).toHaveBeenCalledWith('camera:set', REQUEST);
  });

  it.each(['not_connected', 'closed'])(
    'is not connected when the request fails with %s',
    async (reason) => {
      const request = vi.fn().mockRejectedValue(new Error(reason));
      await expect(requestSwitch(REQUEST, { request })).resolves.toEqual({ kind: 'not_connected' });
    },
  );

  it.each(['timeout', 'busy'])('is no reply when the request fails with %s', async (reason) => {
    const request = vi.fn().mockRejectedValue(new Error(reason));
    await expect(requestSwitch(REQUEST, { request })).resolves.toEqual({ kind: 'no_reply' });
  });
});

describe('createCameraSwitch', () => {
  it('holds the request while it is in flight', () => {
    const cam = createCameraSwitch({ request: () => new Promise(() => {}) });
    void cam.switchTo(REQUEST);
    expect(cam.pending.value).toEqual(REQUEST);
    expect(cam.result.value).toBeNull();
  });

  it('drops the previous outcome when a new request starts', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(RESULT)
      .mockReturnValueOnce(new Promise(() => {}));
    const cam = createCameraSwitch({ request });
    await cam.switchTo(REQUEST);
    void cam.switchTo(REQUEST);
    expect(cam.result.value).toBeNull();
  });

  it('clears the request and sets the outcome together', async () => {
    const cam = createCameraSwitch({ request: vi.fn().mockResolvedValue(RESULT) });
    const switching = cam.switchTo(REQUEST);
    const reader = vi.fn();
    effect(() => reader(cam.pending.value, cam.result.value));
    reader.mockClear();

    await switching;

    expect(reader).toHaveBeenCalledOnce();
    expect(reader).toHaveBeenCalledWith(null, { kind: 'result', result: RESULT });
  });
});
