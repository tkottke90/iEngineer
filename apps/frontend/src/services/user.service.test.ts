import { describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { createUserCache, createUserState, fetchCurrentUser, listUsers } from './user.service';

const thomas = new User({ sub: 's', displayName: 'Thomas Kottke', email: null });

describe('fetchCurrentUser', () => {
  it('reads /api/v1/auth/me into a User', async () => {
    const fetcher = vi.fn().mockResolvedValue({ sub: 's', displayName: 'Thomas Kottke', email: null });
    const user = await fetchCurrentUser(fetcher);
    expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/me');
    expect(user.shortName).toBe('T. Kottke');
  });
});

describe('listUsers', () => {
  it('reads /api/v1/users', async () => {
    const fetcher = vi.fn().mockResolvedValue({ users: [{ id: 2, displayName: 'Ana' }] });
    await expect(listUsers(fetcher)).resolves.toEqual([{ id: 2, displayName: 'Ana' }]);
    expect(fetcher).toHaveBeenCalledWith('/api/v1/users');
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

describe('createUserState', () => {
  it('starts with no user and fills it from the cache', async () => {
    const state = createUserState(createUserCache(vi.fn().mockResolvedValue(thomas)));
    expect(state.user.value).toBeNull();
    state.load();
    await vi.waitFor(() => expect(state.user.value).toBe(thomas));
  });

  it('asks the cache once however many callers load it', async () => {
    const load = vi.fn().mockResolvedValue(thomas);
    const state = createUserState(createUserCache(load));
    state.load();
    state.load();
    await vi.waitFor(() => expect(state.user.value).toBe(thomas));
    expect(load).toHaveBeenCalledOnce();
  });

  it('stays null after a failure and asks again on the next load', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(thomas);
    const state = createUserState(createUserCache(load));
    state.load();
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(state.user.value).toBeNull();
    state.load();
    await vi.waitFor(() => expect(state.user.value).toBe(thomas));
  });
});
