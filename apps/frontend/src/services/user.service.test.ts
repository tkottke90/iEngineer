import { describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { createUserCache, createUserState, fetchCurrentUser, listUsers } from './user.service';

const thomas = new User({ sub: 's', displayName: 'Thomas Kottke', email: null });

describe('fetchCurrentUser', () => {
  it('reads /api/v1/auth/me into a User', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue({ sub: 's', displayName: 'Thomas Kottke', email: null });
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

describe('createUserState iRacing account', () => {
  const linked = {
    sub: 's',
    displayName: 'Thomas Kottke',
    email: null,
    iracingId: '2000',
    iracingName: 'T K',
  };

  it('refresh asks again past the cache and replaces the user', async () => {
    const cache = createUserCache(vi.fn().mockResolvedValue(thomas));
    const fetchUser = vi.fn().mockResolvedValue(new User(linked));
    const state = createUserState(cache, fetchUser);
    state.load();
    await cache.get();
    await state.refresh();
    expect(fetchUser).toHaveBeenCalledOnce();
    expect(state.user.value?.iracingId).toBe('2000');
  });

  it('refresh keeps the known user when the request fails', async () => {
    const cache = createUserCache(vi.fn().mockResolvedValue(thomas));
    const state = createUserState(cache, vi.fn().mockRejectedValue(new Error('down')));
    state.load();
    await cache.get();
    await state.refresh();
    expect(state.user.value).toBe(thomas);
  });

  it.each([
    ['acceptIracing', 'POST', '/api/v1/users/me/iracing/accept'],
    ['unlinkIracing', 'DELETE', '/api/v1/users/me/iracing'],
    ['dismissIracing', 'DELETE', '/api/v1/users/me/iracing/pending'],
  ] as const)('%s sends %s %s and takes the answer as the user', async (action, method, path) => {
    const send = vi.fn().mockResolvedValue(linked);
    const state = createUserState(createUserCache(vi.fn()), vi.fn(), send);
    const user = await state[action]();
    expect(send).toHaveBeenCalledWith(method, path);
    expect(user.iracingName).toBe('T K');
    expect(state.user.value).toBe(user);
  });

  it('rename sends PATCH /me with the name and takes the answer as the user', async () => {
    const send = vi
      .fn()
      .mockResolvedValue({ ...linked, displayName: 'Speedy T', signInName: 'Thomas Kottke' });
    const state = createUserState(createUserCache(vi.fn()), vi.fn(), send);

    const user = await state.rename('Speedy T');

    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/users/me', { displayName: 'Speedy T' });
    expect(user.displayName).toBe('Speedy T');
    expect(state.user.value).toBe(user);
  });

  it('rename sends null to go back to the sign-in name', async () => {
    const send = vi.fn().mockResolvedValue(linked);
    const state = createUserState(createUserCache(vi.fn()), vi.fn(), send);

    await state.rename(null);

    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/users/me', { displayName: null });
  });

  it('setPreferences sends the patch and takes the answer as the user', async () => {
    const send = vi
      .fn()
      .mockResolvedValue({ ...linked, preferences: { streaming: { enabled: false, url: null } } });
    const state = createUserState(createUserCache(vi.fn()), vi.fn(), send);

    const user = await state.setPreferences({ streaming: { enabled: false } });

    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/users/me/preferences', {
      streaming: { enabled: false },
    });
    expect(user.preferences.streaming.enabled).toBe(false);
  });

  it('leaves the user alone when an action fails', async () => {
    const cache = createUserCache(vi.fn().mockResolvedValue(thomas));
    const state = createUserState(cache, vi.fn(), vi.fn().mockRejectedValue(new Error('409')));
    state.load();
    await cache.get();
    await expect(state.acceptIracing()).rejects.toThrow('409');
    expect(state.user.value).toBe(thomas);
  });
});
