import { describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { createUserCache, fetchCurrentUser } from './user.service';

const thomas = new User({ sub: 's', displayName: 'Thomas Kottke', email: null });

describe('fetchCurrentUser', () => {
  it('reads /api/v1/auth/me into a User', async () => {
    const fetcher = vi.fn().mockResolvedValue({ sub: 's', displayName: 'Thomas Kottke', email: null });
    const user = await fetchCurrentUser(fetcher);
    expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/me');
    expect(user.shortName).toBe('T. Kottke');
  });
});

describe('createUserCache', () => {
  it('fetches once and shares the answer', async () => {
    const load = vi.fn().mockResolvedValue(thomas);
    const cache = createUserCache(load);
    await expect(Promise.all([cache.get(), cache.get()])).resolves.toEqual([thomas, thomas]);
    await cache.get();
    expect(load).toHaveBeenCalledOnce();
  });

  it('retries after a failure', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(thomas);
    const cache = createUserCache(load);
    await expect(cache.get()).rejects.toThrow('down');
    await expect(cache.get()).resolves.toBe(thomas);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
