# Design: redirects after sign-in, a failed sign-in and logout

**Status:** Implemented 2026-12-16 on `fix/dev-auth-redirects` (results and deviations at the end).
**Scope:** `apps/server` (config, the auth routes, the logout target).
**Builds on:** `Docs/Specs/overlay-public-url-origin.md` (`api.publicUrl`).

## Intent

In development the API runs at `localhost:3000`, its OIDC callback is `http://localhost:3000/api/v1/auth/code`, and the app runs at `localhost:5173`. Browsers share cookies across ports, so the session is valid at either.

Every redirect after authentication resolves against the API's address, though:

- after signing in: `/`;
- after a failed sign-in: `/?login=failed`;
- after logging out: `new URL('/', callbackUrl)`.

Each one lands on `localhost:3000`, the API's own page, and the developer has to go back to `localhost:5173` by hand. `auth.redirectUrl` was added to name the app's address, but nothing reads it yet.

## Non-goals

- Returning to the page the user was on before signing in. (Since added in the web app: `return-after-sign-in.md`.)
- Moving the OIDC callback through Vite.
- Changes to Authentik. One is needed only if its provider does not allow the post-logout address (see §3).

## 1. Config

- `auth.redirectUrl` is optional, as today.
- It takes the same rule as `api.publicUrl`: an `http` or `https` URL with no query or fragment.
- `appUrlOf(config)` (`src/config.ts`) is the app's address: `auth.redirectUrl`, else `api.publicUrl`, else `null`.

## 2. Redirects

| After                                                                   | Today                       | With an app URL                  | Without one                 |
| ----------------------------------------------------------------------- | --------------------------- | -------------------------------- | --------------------------- |
| Signing in (`GET /api/v1/auth/code`)                                    | `/`                         | the app URL                      | `/`                         |
| A failed sign-in                                                        | `/?login=failed`            | the app URL with `?login=failed` | `/?login=failed`            |
| Logging out (the target, and the provider's `post_logout_redirect_uri`) | `new URL('/', callbackUrl)` | the app URL                      | `new URL('/', callbackUrl)` |

- `loginFailedUrl(config)` builds the failure target. The `/code` route passes it to `passport.authenticate` per request.
- `setupAuth` sets `postLogoutRedirectUrl` from `appUrlOf` once.
- The dev page gate already leaves `?login=failed` pages alone, so a failed sign-in now stops on the app with the flag, not on the API.

## 3. Outside the app

The provider must allow the post-logout address. If Authentik's provider does not list `http://localhost:5173`, logging out in development stops at Authentik's own page. Signing in is unaffected.

**Behind a reverse proxy** (added 2026-12-22). An `https` `auth.callbackUrl` makes the sign-in state cookie (`iengineer_oidc_login`) secure. A proxy that ends HTTPS forwards plain HTTP, so Express sees `req.protocol` as `http`, `cookie-session` refuses to set the secure cookie and swallows the error, and the callback fails with `?login=failed` ("Unable to verify authorization request state"). `api.trustProxy` (Express's `trust proxy`: `true`, a hop count, or addresses and subnets) makes Express read the proxy's `X-Forwarded-Proto`. `createApp` sets it before any middleware. Unset, no proxy is trusted.

## 4. Testing

Server (Mocha, tagged):

- **The config:**
  - `appUrlOf` prefers `redirectUrl`, then `publicUrl`, then gives `null`;
  - the `redirectUrl` rule accepts http(s) and refuses a query, a fragment or another scheme.
- **`loginFailedUrl`:** with an app URL and without one.
- **The `/code` route:** redirects to the app URL after a sign-in, and to `/` without one.
- **The logout target:** `endSessionFor` returns the app URL when it is the post-logout address.

Gates:

- the server's typecheck and tests;
- the root lint.

## 5. Rollout

Branch `fix/dev-auth-redirects`, one commit per step, each green:

1. The config, the redirects and their tests.
2. Docs:
   - this spec's status and results;
   - the Auth section of `apps/server/AGENTS.md`.

## Results

**Route check.** The OIDC callback (`createSignInCallback`) ran over HTTP with a stubbed provider that passes or fails on demand:

| Config                                    | Signed in                       | Failed                                    |
| ----------------------------------------- | ------------------------------- | ----------------------------------------- |
| `auth.redirectUrl: http://localhost:5173` | `302 http://localhost:5173/`    | `302 http://localhost:5173/?login=failed` |
| unset                                     | `302 /` (the API's own address) | `302 /?login=failed`                      |

**Tests.** The server suite has 2400 tests, up from 2382 (18 new):

- the `redirectUrl` rule;
- `appUrlOf`, `loginFailedUrl` and `postLogoutUrlFor`;
- the sign-in callback's failure target and its redirect with and without an app URL.

The existing `endSessionFor` tests already cover passing the post-logout address to the provider.

**With Authentik.** Confirmed by the user on 2026-12-16: after a restart, refreshing `localhost:5173` while signed out went through Authentik and landed back on `localhost:5173`.

## Deviations

- **No new `endSessionFor` tests.** It passes whatever address it is given, and its tests already cover that; the new logic is in `postLogoutUrlFor`.
- **The callback became injectable.** `/code` is built by `createSignInCallback(deps)`, like `createLogoutHandler`, so the redirects can be tested without passport.
