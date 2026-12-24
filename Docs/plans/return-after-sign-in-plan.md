# Plan: stay on your page through a token refresh and a sign-in

Design: `Docs/Specs/return-after-sign-in.md`. All paths are under `apps/frontend/src` unless they start with `Docs/` or
`apps/`. Each step is one commit and ends green: `npm test -w @iracing-engineer/frontend`.

## 1. The socket checks the session before signing out

**Tests first** (`services/socket.test.ts`). Add `checkSession: vi.fn().mockResolvedValue('signed-in')` to `deps`.
Write these and see them fail:

- `signed-in` after `system:error:unauthorized`: no `toLogin`; a new socket after 1 s; it subscribes again on open.
- `signed-out`: `toLogin` once, no new socket.
- `unknown`, and a `checkSession` that rejects: no `toLogin`; reconnects.
- Two `unauthorized` replies: one check.
- A `subscribe` during the check opens no socket. Leaving every channel during the check opens none afterwards.
- A server that refuses every time: delays go 1, 2, 4, 8, 15, 15 s.

Update the two existing tests that expect `toLogin` synchronously (the unauthorized reply, and the one that rejects a
request): give them `signed-out` and await the check.

**Code** (`services/socket.ts`):

- `SocketDeps.checkSession(): Promise<'signed-in' | 'signed-out' | 'unknown'>`. The browser one does
  `fetch('/api/v1/auth/me', { credentials: 'same-origin' })`: ok is `signed-in`, 401 is `signed-out`, any other status
  or a throw is `unknown`.
- `#receive`: `unauthorized` calls `#recheck()` instead of `#signOut()`. Every other parsed message sets
  `#attempt = 0`; remove that line from `onopen`.
- `onmessage` ignores a socket that is no longer `#ws`.
- `#recheck()`: set `#checking`, `#disconnect()`, await the check (a rejection is `unknown`), clear `#checking`. Then
  `signed-out` calls `#signOut()`; otherwise `#scheduleReconnect()` if any channel is left.
- `#connect()` also returns while `#checking`.
- 4001 is unchanged. Update the class comment.

The existing backoff test may assume the reset happens on open. If it does, have it receive a reply before the drop.

## 2. Save the path on redirect, restore it after sign-in

**Tests first** (`services/return-path.test.tsx`, taking over from `routes/schedule/join-resume.test.tsx`):

- Saves path and query; takes it once.
- Older than 10 minutes: not returned, and removed.
- Rejects `//host`, `https://…`, `/api/…`, and unreadable stored JSON.
- Blocked storage does not throw.
- `ReturnAfterSignIn` routes with `replace` at `/`; does nothing on another path; keeps the entry on `?login=failed`.

**Code:**

- `services/return-path.ts`: key `iengineer.return`, value `{ path, at }`. `rememberPath(path, now?, storage?)` and
  `takeReturnPath(now?, storage?)`, with every storage access guarded as in `join-resume.ts`.
- `components/return-after-sign-in.tsx`: on mount, if `path === '/'` and `!loginFailed(location.search)`, take the
  path and `route(it, true)`. Renders nothing.
- `services/api.ts`: export `toLogin()`, which calls `rememberPath(location.pathname + location.search)` and then
  `location.assign(LOGIN_URL)`. The browser deps of both `api.ts` and `socket.ts` use it.
- `app.tsx`: `<ReturnAfterSignIn />` replaces `<JoinResume />`.

## 3. Delete the join special case

- Delete `routes/schedule/join-resume.ts` and its test.
- `join-page.tsx`: remove `rememberJoin` and `forgetJoin`. Keep the `UnauthorizedError` early return.
- `join-page.test.tsx`: remove the token assertions. Keep "no alert while the browser goes to sign in". The saved
  path itself is covered by step 2.

## 4. Docs

- `apps/frontend/AGENTS.md`: replace "Joining while signed out" with the general rule: every automatic redirect goes
  through `toLogin()`.
- `Docs/Specs/schedule-core.md`: in the join resume section, point to the new design.
- `Docs/Specs/auth-redirects.md`: note that the "return to the page" non-goal is covered by the new design.
- `Docs/Specs/return-after-sign-in.md`: status and results.

## 5. Verify

`npm run build && npm run typecheck && npm run lint && npm test`.

**By hand, against a real provider** (the tests fake both the server and the provider):

1. Sign in and open an overlay editor.
2. In the browser's dev tools, delete the `iengineer_auth` cookie only.
3. Restart the server, so the socket reconnects.
4. Expected: the page stays. Before this change it should land on `/`, which confirms the cause.
5. Delete both cookies and restart again. Expected: sign-in, then back to the editor.

Signing out fully in step 5 may show the provider's login form, which is the slow path the 10-minute limit applies to.
