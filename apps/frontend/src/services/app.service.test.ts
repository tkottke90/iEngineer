import { describe, expect, it, vi } from 'vitest';
import { createAppConfigState, fetchAppConfig } from './app.service';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('fetchAppConfig', () => {
  it('reads /api/v1/app', async () => {
    const fetcher = vi.fn().mockResolvedValue({ publicUrl: 'https://x.example' });
    await expect(fetchAppConfig(fetcher)).resolves.toEqual({ publicUrl: 'https://x.example' });
    expect(fetcher).toHaveBeenCalledWith('/api/v1/app');
  });
});

describe('createAppConfigState', () => {
  it('has no public URL until loaded', () => {
    expect(createAppConfigState(vi.fn()).publicUrl.value).toBeNull();
  });

  it('holds the public URL once loaded', async () => {
    const state = createAppConfigState(() => Promise.resolve({ publicUrl: 'https://x.example' }));
    state.load();
    await settle();
    expect(state.publicUrl.value).toBe('https://x.example');
  });

  it('asks only once', async () => {
    const fetch = vi.fn().mockResolvedValue({ publicUrl: null });
    const state = createAppConfigState(fetch);
    state.load();
    state.load();
    await settle();
    state.load();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('stays without a public URL after a failure, and asks again on the next load', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ publicUrl: 'https://x.example' });
    const state = createAppConfigState(fetch);
    state.load();
    await settle();
    expect(state.publicUrl.value).toBeNull();
    state.load();
    await settle();
    expect(state.publicUrl.value).toBe('https://x.example');
  });
});
