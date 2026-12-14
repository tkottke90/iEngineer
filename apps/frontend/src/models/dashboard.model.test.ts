import { describe, expect, it, vi } from 'vitest';
import { samples } from '@/dashboard/samples';
import { DashboardState } from './dashboard.model';

describe('DashboardState', () => {
  it('starts loading with nothing known', () => {
    expect(new DashboardState().snapshot).toEqual({ dashboard: null, status: 'loading', error: null, receivedAt: null });
  });

  it('is ready with the snapshot after an update', () => {
    const state = new DashboardState();
    state.update(samples.live, 1000);
    expect(state.snapshot).toEqual({ dashboard: samples.live, status: 'ready', error: null, receivedAt: 1000 });
  });

  it('keeps the last snapshot when a fetch fails', () => {
    const state = new DashboardState();
    state.update(samples.live, 1000);
    const error = new Error('offline');
    state.fail(error);
    expect(state.snapshot).toEqual({ dashboard: samples.live, status: 'error', error, receivedAt: 1000 });
  });

  it('clears the error on the next update', () => {
    const state = new DashboardState();
    state.fail(new Error('offline'));
    state.update(samples.stale, 2000);
    expect(state.snapshot.status).toBe('ready');
    expect(state.snapshot.error).toBeNull();
  });

  it('replaces the snapshot object on every change', () => {
    const state = new DashboardState();
    const before = state.snapshot;
    state.update(samples.live);
    expect(state.snapshot).not.toBe(before);
  });

  it('notifies subscribers until they unsubscribe', () => {
    const state = new DashboardState();
    const listener = vi.fn();
    const off = state.subscribe(listener);
    state.update(samples.live);
    state.fail(new Error('offline'));
    off();
    state.reset();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
