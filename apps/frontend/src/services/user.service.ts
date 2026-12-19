import type { PreferencesPatch, Viewers } from '@iracing-engineer/types';
import { signal, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { User } from '@/models/user.model';
import { apiFetch, apiSend } from './api';

export const LOGOUT_URL = '/api/v1/auth/logout';

export async function fetchCurrentUser(fetcher = apiFetch<unknown>): Promise<User> {
  return User.from(await fetcher('/api/v1/auth/me'));
}

/** Everyone who has signed in, by name: who an overlay or style can be shared with. */
export async function listUsers(
  fetcher = apiFetch<{ users: Viewers['users'] }>,
): Promise<Viewers['users']> {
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

/** Sends a request (with a JSON body, when given) whose answer is the caller's user. */
export type UserSender = (method: string, path: string, body?: unknown) => Promise<unknown>;

const ME = '/api/v1/users/me';
const IRACING = `${ME}/iracing`;

export interface UserState {
  /** The signed-in user, or null until they are known (or when the server cannot say who they are). */
  user: ReadonlySignal<User | null>;
  /** Asks once; after a failure the next call asks again. */
  load(): void;
  /** Asks again, past the cache: the hub may have linked an iRacing account since. A failure keeps the user. */
  refresh(): Promise<void>;
  /** Links the pending iRacing account (Docs/Specs/iracing-account-link.md §5); rejects with the server's error. */
  acceptIracing(): Promise<User>;
  /** Unlinks the iRacing account. */
  unlinkIracing(): Promise<User>;
  /** Forgets the pending iRacing account. */
  dismissIracing(): Promise<User>;
  /** Sets the name others see, or goes back to the sign-in name (null); rejects with the server's error. */
  rename(name: string | null): Promise<User>;
  /** Changes some preferences (Docs/Specs/preferences.md §1); null resets a key. Rejects with the server's error. */
  setPreferences(patch: PreferencesPatch): Promise<User>;
}

export function createUserState(
  cache: UserCache = createUserCache(),
  fetchUser: () => Promise<User> = fetchCurrentUser,
  send: UserSender = (method, path, body) => apiSend<unknown>(method, path, body),
): UserState {
  const user = signal<User | null>(null);
  let asked = false;
  const update = async (method: string, path: string, body?: unknown) => {
    const next = User.from(
      await (body === undefined ? send(method, path) : send(method, path, body)),
    );
    user.value = next;
    return next;
  };
  return {
    user,
    async refresh() {
      try {
        user.value = await fetchUser();
      } catch {
        // Keep the user already known: the menu still works with what it has.
      }
    },
    acceptIracing: () => update('POST', `${IRACING}/accept`),
    unlinkIracing: () => update('DELETE', IRACING),
    dismissIracing: () => update('DELETE', `${IRACING}/pending`),
    rename: (name) => update('PATCH', ME, { displayName: name }),
    setPreferences: (patch) => update('PATCH', `${ME}/preferences`, patch),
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

/** Fetches the signed-in user again, for every caller. */
export const refreshCurrentUser = () => userState.refresh();

/** The iRacing account actions on the shared user; each replaces it with the server's answer. */
export const iracingActions = {
  accept: () => userState.acceptIracing(),
  unlink: () => userState.unlinkIracing(),
  dismiss: () => userState.dismissIracing(),
};

/** The account's own settings on the shared user; each replaces it with the server's answer. */
export const accountActions = {
  rename: (name: string | null) => userState.rename(name),
  setPreferences: (patch: PreferencesPatch) => userState.setPreferences(patch),
};
