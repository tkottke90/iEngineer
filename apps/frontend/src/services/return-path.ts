// The page to go back to after signing in (Docs/Specs/return-after-sign-in.md). Sign-in comes back to the app's root,
// so the path waits in this tab's sessionStorage. Storage can be missing or refuse (a private window), so every access
// is guarded.

export const RETURN_KEY = 'iengineer.return';

/** A sign-in abandoned longer ago than this no longer moves the user. */
const MAX_AGE_MS = 10 * 60 * 1000;

// Reading sessionStorage itself can throw where storage is blocked, so the lookup sits inside each try.
const session = (storage?: Storage): Storage | undefined => storage ?? globalThis.sessionStorage;

export function rememberPath(path: string, now = Date.now(), storage?: Storage): void {
  try {
    session(storage)?.setItem(RETURN_KEY, JSON.stringify({ path, at: now }));
  } catch {
    // Without storage, sign-in still works; only the return is lost.
  }
}

/** The saved page, or null: none, too old, or not a page of this app. Removes it either way. */
export function takeReturnPath(now = Date.now(), storage?: Storage): string | null {
  try {
    const stored = session(storage)?.getItem(RETURN_KEY);
    session(storage)?.removeItem(RETURN_KEY);
    const { path, at } = JSON.parse(stored ?? 'null') ?? {};
    return typeof path === 'string' && now - at < MAX_AGE_MS && isAppPage(path) ? path : null;
  } catch {
    return null;
  }
}

// Resolved as the browser would, so `//host` and its backslash and whitespace spellings are caught.
function isAppPage(path: string): boolean {
  const base = 'http://app.invalid';
  const url = new URL(path, base);
  return path.startsWith('/') && url.origin === base && !/^\/api(\/|$)/.test(url.pathname);
}
