import type { Viewers } from '@iracing-engineer/types';
import { signal, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { User } from '@/models/user.model';
import { apiFetch } from './api';

export const LOGOUT_URL = '/api/v1/auth/logout';

export async function fetchCurrentUser(fetcher = apiFetch<unknown>): Promise<User> {
  return User.from(await fetcher('/api/v1/auth/me'));
}

/** Everyone who has signed in, by name: who an overlay or style can be shared with. */
export async function listUsers(fetcher = apiFetch<{ users: Viewers['users'] }>): Promise<Viewers['users']> {
  return (await fetcher('/api/v1/users')).users;
}

export interface UserCache {
  /** The signed-in user, fetched on first call and shared after; a failure is forgotten so the next call retries. */
  get(): Promise<User>;
}

export function createUserCache(load: () => Promise<User> = fetchCurrentUser): UserCache {
  let pending: Promise<User> | undefined;
  return {
    get() {
      pending ??= load().catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
      return pending;
    },
  };
}

export interface UserState {
  /** The signed-in user, or null until they are known (or when the server cannot say who they are). */
  user: ReadonlySignal<User | null>;
  /** Asks once; after a failure the next call asks again. */
  load(): void;
}

export function createUserState(cache: UserCache = createUserCache()): UserState {
  const user = signal<User | null>(null);
  let asked = false;
  return {
    user,
    load() {
      if (asked) return;
      asked = true;
      cache.get().then(
        (u) => {
          user.value = u;
        },
        () => {
          asked = false;
        },
      );
    },
  };
}

const userState = createUserState();

/** The signed-in user, shared by every caller; null until they are known. */
export function useCurrentUser(): ReadonlySignal<User | null> {
  useEffect(() => userState.load(), []);
  return userState.user;
}
