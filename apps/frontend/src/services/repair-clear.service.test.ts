import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { clearError, clearRepairTime, createRepairClear } from './repair-clear.service';

const TARGET = { sessionKey: '77:0', carIdx: 3 };

describe('clearing the held repair time', () => {
  it('posts the car the page shows to the strategy route', async () => {
    const send = vi.fn().mockResolvedValue({ cleared: { leftS: 80, optLeftS: 20 } });
    await expect(clearRepairTime(TARGET, send)).resolves.toEqual({
      cleared: { leftS: 80, optLeftS: 20 },
    });
    expect(send).toHaveBeenCalledWith('POST', '/api/v1/strategy/repair/clear', TARGET);
  });

  it('says it worked, and is no longer clearing', async () => {
    const state = createRepairClear(vi.fn().mockResolvedValue({ cleared: {} }));
    await expect(state.clear(TARGET)).resolves.toBe(true);
    expect(state.clearing.value).toBe(false);
    expect(state.error.value).toBeNull();
  });

  it('says why it did not work, and keeps going', async () => {
    const send = vi
      .fn()
      .mockRejectedValue(new ApiError(409, 'x', 'repair_reported', 'The game is reporting it'));
    const state = createRepairClear(send);
    await expect(state.clear(TARGET)).resolves.toBe(false);
    expect(state.error.value).toBe('The game is reporting the repair time again');
    expect(state.clearing.value).toBe(false);
  });

  it('forgets an earlier error when it tries again', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, 'x', 'nothing_held'))
      .mockResolvedValueOnce({ cleared: {} });
    const state = createRepairClear(send);
    await state.clear(TARGET);
    expect(state.error.value).toBe('No repair time is held any more');
    await state.clear(TARGET);
    expect(state.error.value).toBeNull();
  });
});

describe('clearError', () => {
  it.each([
    [new ApiError(409, 'x', 'repair_reported'), 'The game is reporting the repair time again'],
    [new ApiError(409, 'x', 'nothing_held'), 'No repair time is held any more'],
    [new ApiError(404, 'x'), "That isn't a car you can clear"],
    [new Error('offline'), "Couldn't reach the server"],
  ])('words %s', (error, words) => {
    expect(clearError(error)).toBe(words);
  });
});
