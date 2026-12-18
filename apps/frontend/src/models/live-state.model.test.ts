import { effect } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import { samples } from '@/dashboard/samples';
import type { DashboardDTO } from '@iracing-engineer/types';
import { LiveState } from './live-state.model';

describe('LiveState', () => {
  it('starts loading with nothing known', () => {
    expect(new LiveState<DashboardDTO>().snapshot.value).toEqual({
      data: null,
      status: 'loading',
      error: null,
      receivedAt: null,
    });
  });

  it('is ready with the snapshot after an update', () => {
    const state = new LiveState<DashboardDTO>();
    state.update(samples.live, 1000);
    expect(state.snapshot.value).toEqual({
      data: samples.live,
      status: 'ready',
      error: null,
      receivedAt: 1000,
    });
  });

  it('keeps the last snapshot when a fetch fails', () => {
    const state = new LiveState<DashboardDTO>();
    state.update(samples.live, 1000);
    const error = new Error('offline');
    state.fail(error);
    expect(state.snapshot.value).toEqual({
      data: samples.live,
      status: 'error',
      error,
      receivedAt: 1000,
    });
  });

  it('clears the error on the next update', () => {
    const state = new LiveState<DashboardDTO>();
    state.fail(new Error('offline'));
    state.update(samples.stale, 2000);
    expect(state.snapshot.value.status).toBe('ready');
    expect(state.snapshot.value.error).toBeNull();
  });

  it('replaces the snapshot object on every change', () => {
    const state = new LiveState<DashboardDTO>();
    const before = state.snapshot.value;
    state.update(samples.live);
    expect(state.snapshot.value).not.toBe(before);
  });

  it('notifies readers of each change', () => {
    const state = new LiveState<DashboardDTO>();
    const reader = vi.fn();
    const stop = effect(() => reader(state.snapshot.value));
    state.update(samples.live);
    state.fail(new Error('offline'));
    stop();
    state.reset();
    expect(reader).toHaveBeenCalledTimes(3);
  });
});
