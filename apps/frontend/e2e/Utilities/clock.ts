import { CLOCK_URL } from './simulator';

// The API server's clock, moved forward by a simulator's repair skip and put back after a suite that used it: the
// skew would otherwise carry into every suite that runs after (e2e/Environment/clock.mjs).

/** Puts the server's clock back to the real time; resolves false when there is no such control (a stack not started by Playwright). */
export async function resetServerClock(): Promise<boolean> {
  try {
    return (await fetch(`${CLOCK_URL}/reset`, { method: 'POST' })).ok;
  } catch {
    return false;
  }
}
