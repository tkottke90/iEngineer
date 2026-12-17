# Contract: Desktop identity over HTTPS (v1)

**Status:** Current (2026-12).
**Caller:** the Tauri client (`apps/tauri-client/src-tauri/src/account/`).
**Server:** `apps/server` (`handlers/auth.ts` `/desktop`, `handlers/clients.ts`, `entities/desktop-auth.ts`).
**Design:** `Docs/Specs/iracing-account-link.md`.
**Setup:** `Docs/Engineering/authentik-desktop-provider.md` (the Authentik provider and the server config).

The Tauri client signs in with OIDC and registers its `client_id` to the signed-in user over the server's HTTPS API. Only identity travels this way. Telemetry and camera control stay on Redis (`redis-streams.md`, `camera.md`), and a token never goes into a Redis payload.

## Sign-in

The client signs in against a **public** OIDC provider, separate from the web app's confidential one:
- authorization code with PKCE (S256);
- the system browser;
- a loopback redirect, `http://127.0.0.1:<random port>/callback` (RFC 8252 §7.3);
- scopes `openid profile offline_access`.

The refresh token is kept in the OS keychain (service `iEngineer`, account = the server origin). The access token stays in memory and is used only for the calls below.

## `GET /api/v1/auth/desktop`

No authentication: sign-in starts here.

| Status | Body |
| --- | --- |
| 200 | `{ "issuer": "https://auth.example/application/o/iengineer-desktop/", "clientId": "iengineer-desktop" }` |
| 404 | `{ "message": "Desktop sign-in is not configured" }` (`auth.desktop` unset) |

`clientId` is the provider's client id. The client discovers the endpoints from `{issuer}/.well-known/openid-configuration`.

## `PUT /api/v1/clients/:clientId`

Registers the client to the token's user. A client belongs to at most one user; registering it again from another account moves it. The call is idempotent, and the client makes it after every sign-in and at every launch.

- **Authorization:** `Bearer <access token>`, a JWT from the desktop provider. The server checks:
  - the signature, against the provider's JWKS;
  - the issuer;
  - `aud` = the desktop client id;
  - the expiry.
- **`:clientId`:** a UUID, the Tauri client's `client_id`. A replay's `replay-<uuid>` never matches, so a replay cannot be registered.

| Status | Body | Meaning |
| --- | --- | --- |
| 200 | `{ "clientId": "…", "user": { "displayName": "Jane Doe" } }` | registered |
| 400 | `{ "message": …, "details": [zod issues] }` | not a UUID |
| 401 | `{ "message": "Sign in required" }` | no bearer token, or one the server refuses |
| 403 | `{ "message": "Sign in to the web app first" }` | the token's `sub` has never signed in to the web app |
| 404 | `{ "message": "Desktop sign-in is not configured" }` | |
| 503 | `{ "message": … }` | the provider's JWKS or PostgreSQL is unavailable |

A desktop token only looks users up. It never creates one and never writes their groups.

## `DELETE /api/v1/clients/:clientId`

Same authorization and id rule. It removes the registration if the caller owns it and answers **204** either way. The client calls it at sign-out, before revoking its refresh token at the provider.

## What a registration does

While a registered client publishes live session events (`iracing:events:session`), the server links their `player_user_id` to the client's user as the user's iRacing account (`Docs/Specs/iracing-account-link.md` §4). The events themselves are unchanged.
