import { useEffect, useState } from 'preact/hooks';
import { User } from '@/models/user.model';
import { apiFetch } from './api';

export const LOGOUT_URL = '/api/v1/auth/logout';

export async function fetchCurrentUser(fetcher = apiFetch<unknown>): Promise<User> {
  return User.from(await fetcher('/api/v1/auth/me'));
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

const cache = createUserCache();

/** The signed-in user, or null until they are known (or when the server cannot say who they are). */
export function useCurrentUser(): User | null {
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    let live = true;
    cache.get().then(
      (u) => live && setUser(u),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  return user;
}
