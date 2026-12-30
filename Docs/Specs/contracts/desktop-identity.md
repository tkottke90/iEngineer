# Contract: Desktop identity over HTTPS (v1)

**Status:** Current (2026-12).
**Caller:** the Tauri client (`apps/tauri-client/src-tauri/src/account/`).
**Server:** `apps/server` (`handlers/auth.ts` `/desktop`, `handlers/clients.ts`, `entities/desktop-auth.ts`).
**Design:** `Docs/Specs/iracing-account-link.md`.
**Setup:**

- `Docs/Engineering/authentik-desktop-provider.md`: the Authentik provider and the server config;
- `Docs/Engineering/nginx-proxy-manager-redis.md`: Redis reached from outside the LAN.

The Tauri client signs in with OIDC and registers its `client_id` to the signed-in user over the server's HTTPS API. Registration also hands the client its own Redis user and password (`Docs/Specs/client-redis-credentials.md`). Telemetry and camera control stay on Redis (`redis-streams.md`, `camera.md`), and a token never goes into a Redis payload.

## Sign-in

The client signs in against a **public** OIDC provider, separate from the web app's confidential one:

- authorization code with PKCE (S256);
- the system browser;
- a loopback redirect, `http://127.0.0.1:<random port>/callback` (RFC 8252 §7.3);
- scopes `openid profile offline_access`.

The refresh token is kept in the OS keychain (service `iEngineer`, account = the server origin). The access token stays in memory and is used only for the calls below.

## `GET /api/v1/auth/desktop`

No authentication: sign-in starts here.

| Status | Body                                                                                                     |
| ------ | -------------------------------------------------------------------------------------------------------- |
| 200    | `{ "issuer": "https://auth.example/application/o/iengineer-desktop/", "clientId": "iengineer-desktop" }` |
| 404    | `{ "message": "Desktop sign-in is not configured" }` (`auth.desktop` unset)                              |

`clientId` is the provider's client id. The client discovers the endpoints from `{issuer}/.well-known/openid-configuration`.

## `PUT /api/v1/clients/:clientId`

Registers the client to the token's user. A client belongs to at most one user; registering it again from another account moves it. The call is idempotent, and the client makes it after every sign-in and at every launch.

- **Authorization:** `Bearer <access token>`, a JWT from the desktop provider. The server checks:
  - the signature, against the provider's JWKS;
  - the issuer;
  - `aud` = the desktop client id;
  - the expiry.
- **`:clientId`:** a UUID, the Tauri client's `client_id`. A replay's `replay-<uuid>` never matches, so a replay cannot be registered.

| Status | Body                                                                                                              | Meaning                                                                                                   |
| ------ | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 200    | `{ "clientId": "…", "user": { "displayName": "Jane Doe" }, "redis": { "url", "username", "password" } \| null }`  | registered                                                                                                |
| 400    | `{ "message": …, "details": [zod issues] }`                                                                       | not a UUID                                                                                                |
| 401    | `{ "message": "Sign in required" }`                                                                               | no bearer token, or one the server refuses                                                                |
| 409    | `{ "message": …, "details": { "code": "version_mismatch", "serverVersion": "2.1.0", "clientVersion": "1.4.2" } }` | the client is on another major version than the server (below); no credentials issued, nothing registered |
| 409    | `{ "message": …, "details": { "code": "client_removed" } }`                                                       | the user removed this client on the web and this is not a sign-in (below); no credentials issued          |
| 403    | `{ "message": "Sign in to the web app first" }`                                                                   | the token's `sub` has never signed in to the web app                                                      |
| 404    | `{ "message": "Desktop sign-in is not configured" }`                                                              |                                                                                                           |
| 503    | `{ "message": … }`                                                                                                | the provider's JWKS or PostgreSQL is unavailable                                                          |
| 503    | `{ "message": "Redis credentials could not be issued" }`                                                          | Redis refused to create the client's user; retry                                                          |

A desktop token only looks users up. It never creates one and never writes their groups.

### Version header

The client sends its version on every registration: `X-Client-Version: 1.4.2` (`MAJOR.MINOR.PATCH`). The server compares only the **major** (the versioning policy in `AGENTS.md`); a request with no header, or one that is not a version, counts as major 0. A different major answers 409 before anything is issued or stored, and the client leaves the sign-in as it is, publishes nothing and shows both versions (`Docs/Specs/release-deployment.md` §2). A registration that passes the gate stores the version on the client (`clients.client_version`, overwritten at every registration) when it is a plain `MAJOR.MINOR.PATCH`, else null (`Docs/Specs/client-version-display.md`).

`GET /api/v1/version`, unauthenticated, answers `{ "version": "1.4.2", "major": 1 }`.

When the server starts on a different version than the one it last ran (it records it in Redis under `<keyPrefix>:server-version`), it clears every client's stored password, so their Redis users are deleted and their connections close. A client whose Redis connection is refused for its credentials registers again, which issues new ones or answers 409.

### Sign-in header and removed clients

The client sends `X-Registration: sign-in` on the registration that follows a person signing in, and on no other. Every other registration (at launch, on Retry, after Redis refuses its credentials) is automatic.

A client its user removed on the web stays removed: an automatic registration for that user answers 409 `client_removed`, and the client forgets its sign-in and shows the message. A registration with the header clears the removal. An app older than the header sends none, so it cannot add a removed PC back until it is updated. The removal is kept per client and user: another user may register the same client. `DELETE /api/v1/clients/:clientId` (sign-out) records no removal.

This keeps a removal from undoing itself. It does not revoke access: whoever holds the PC can sign in again if the provider allows.

### `redis`

Every registration creates or replaces the Redis user `client-<clientId>` with a **new password**, so the previous one stops working:

```json
{
  "url": "redis://homelab:6379",
  "username": "client-6f1c…",
  "password": "<43 characters, base64url>"
}
```

- `url` is the server's `redis.clientUrl`, with no credentials in it. The client percent-encodes the username and password into it to connect.
- `redis` is `null` when `redis.clientUrl` is unset; then no user is created and the client does not publish.
- The client keeps the credentials in memory only and never logs the password.
- The server stores only the password's SHA-256, and restores every client's user from it after Redis restarts.

## `DELETE /api/v1/clients/:clientId`

Same authorization and id rule. It removes the registration if the caller owns it and answers **204** either way. When it removed one, it also deletes the Redis user `client-<clientId>`, and Redis closes that client's connections. The client calls it at sign-out, before revoking its refresh token at the provider.

## The user's clients on the web

The web app's signed-in routes (`Docs/Specs/preferences.md` §1) list and remove the caller's clients with the session cookie, not the desktop token:

- `GET /api/v1/users/me/clients` answers `{ clients: [{ clientId, registeredAt, lastSeenAt, connected, clientVersion }] }`, newest registration first. `clientVersion` is the version it sent when it last registered, or null while unknown. `connected` is whether the client's camera presence is current; `lastSeenAt` is when the server last saw it (written at most once a minute), or null.
- `DELETE /api/v1/users/me/clients/:clientId` (a UUID, else **400**) removes the registration and deletes the Redis user `client-<clientId>`, as the desktop route does. It also records the removal (above). It answers **204**, or **404** when the caller does not own the client. The app on that PC loses its connection and must sign in again.

## What a registration does

While a registered client publishes live session events (`iracing:events:session`), the server links their `player_user_id` to the client's user as the user's iRacing account (`Docs/Specs/iracing-account-link.md` §4). The events themselves are unchanged.
