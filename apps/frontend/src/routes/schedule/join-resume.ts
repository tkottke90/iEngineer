// A join link opened while signed out (Docs/Specs/schedule-core.md §3, Join). Any 401 sends the browser to sign in,
// and sign-in comes back to the app's root, not to the link, so the token waits in this tab's sessionStorage until
// the join succeeds or fails. Storage can be missing or refuse (a private window), so every access is guarded.

import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';

export const JOIN_KEY = 'iengineer.schedule.join';

export const JOIN_PREFIX = '/schedule/join/';

// Reading sessionStorage itself can throw where storage is blocked, so the lookup sits inside each try.
const session = (storage?: Storage): Storage | undefined => storage ?? globalThis.sessionStorage;

export function rememberJoin(token: string, storage?: Storage): void {
  try {
    session(storage)?.setItem(JOIN_KEY, token);
  } catch {
    // Without storage the join still works while signed in; only the resume after sign-in is lost.
  }
}

export function forgetJoin(storage?: Storage): void {
  try {
    session(storage)?.removeItem(JOIN_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** The join page to resume on `path`, or null: none waiting, or already on a join page. */
export function resumePath(path: string, storage?: Storage): string | null {
  if (path.startsWith(JOIN_PREFIX)) return null;
  let token: string | null = null;
  try {
    token = session(storage)?.getItem(JOIN_KEY) ?? null;
  } catch {
    return null;
  }
  return token ? `${JOIN_PREFIX}${encodeURIComponent(token)}` : null;
}

/** Goes back to a join link opened while signed out, once sign-in has returned to the app. Renders nothing. */
export function JoinResume(): null {
  const { path, route } = useLocation();
  useEffect(() => {
    const resume = resumePath(path);
    if (resume) route(resume, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- only on the load sign-in returns to
  return null;
}
