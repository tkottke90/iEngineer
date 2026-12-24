# Design: stay on your page through a token refresh and a sign-in

**Status:** Implemented 2026-12-24; not yet checked against a real provider. Plan: `Docs/plans/return-after-sign-in-plan.md`.
**Scope:** `apps/frontend` only. No server, config or wire-contract change.

## Intent

A user working on an overlay or a schedule gets sent to the home page and has to find their way back. A token refresh
should be invisible, and a real sign-in should return them to the page they were on or were opening.

## Cause (from reading the code, not reproduced)

1. A WebSocket upgrade cannot refresh an expired access token (`createSocketAuthenticator`).
2. A reconnect or new socket after expiry gets `system:error:unauthorized`.
3. `SocketClient` treats that as signed out and navigates to login.
4. The provider still has a session, so it returns at once, always to `/`.

The header subscribes on every page, so any page is affected.

## Goals and non-goals

- Goal: an expired access token with a valid refresh token never leaves the page.
- Goal: after a real sign-in, land on the page you were on or were opening, query string included.
- Non-goals: restoring unsaved edits; returning across tabs; a server-side `returnTo`; refreshing during the upgrade.
- Anti-goals: a redirect or reconnect loop; being moved somewhere by a sign-in abandoned long ago.

## Approaches

**Socket.** (A) Check the session over HTTP, then reconnect: small, client-only. (B) Refresh during the upgrade: fixes
the source, but a rotated refresh token lost on a handshake signs the user out. (C) Refresh on a timer: constant
traffic, missed by sleeping tabs, still needs A. **Picked: A.**

**Return.** (A) Remember the path in `sessionStorage`: no server change, per tab. (B) Pass it through `/auth/login`:
survives a change of tab, needs server work and open-redirect protection. **Picked: A.**

## Design

### Socket (`services/socket.ts`)

On `system:error:unauthorized`, close the socket and ask `GET /api/v1/auth/me` (plain `fetch`, not `apiFetch`):

| Answer                        | Action                                 |
| ----------------------------- | -------------------------------------- |
| 200                           | reconnect with backoff and resubscribe |
| 401                           | sign out, as today                     |
| anything else, or no response | reconnect with backoff                 |

- One check at a time; no new socket opens while it runs, and late messages from the closed socket are ignored.
- The backoff resets on the first message that is not `unauthorized`, not on open. A server that keeps refusing a valid
  session is retried at the slowest step instead of every second.
- Close code 4001 (logout) still goes straight to login.

### Return (new module, replaces `routes/schedule/join-resume.ts`)

- Both automatic redirects (`services/api.ts`, `services/socket.ts`) save `pathname + search` and the time first.
- On a load at `/` without `?login=failed`, a saved path under 10 minutes old is routed to (replacing history) and
  removed. An older one is removed. A failed sign-in keeps it for the retry.
- Only same-origin app paths are followed: one leading `/`, not `//`, not under `/api`.
- Storage that is missing or throws is ignored.
- The join-link special case is deleted: its URL is an ordinary path to return to.

### Unchanged

With unsaved edits, the browser's leave warning still appears before a real sign-in redirect. Edits are lost if the
user continues.

## Testing

Vitest: the three answers in the table, a single check for several `unauthorized` replies, the backoff; save, restore,
expiry, failed sign-in, rejected paths and blocked storage; the join page's signed-out return.

## Docs to update

`apps/frontend/AGENTS.md` (joining while signed out), `schedule-core.md` (join resume), and a note in
`auth-redirects.md` that its "return to the page" non-goal is now covered here.

## Results

- Before the fix, the new socket tests failed: the client signed out on the first `unauthorized` reply with a session
  that was still good.
- After it, the frontend's Vitest suite passes (2034 tests).
- In Chromium against the Vite app, with the API, socket and provider stubbed: a refused socket with a good session
  reconnected without a page load, and an ended session came back to the same page and query after sign-in.
- Not done: the manual check with a real provider (plan, step 5).
