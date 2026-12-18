# Design: linking a user's iRacing account through the desktop client

**Status:** Implemented 2026-12-16 on `feat/iracing-account-link` (results and deviations at the end).
**Scope:** `apps/tauri-client` (sign-in, client registration), `apps/server` (desktop auth, client registry, linking, user actions), `apps/frontend` (the user menu).
**Contract:** `Docs/Specs/contracts/desktop-identity.md`.
**Builds on:** `Docs/Specs/overlay-ownership.md` (users, the groups snapshot), `Docs/Specs/contracts/redis-streams.md` (session events, `client_id`).

## Intent

`users.iracing_id` exists, and race control's auto view reads it, but nothing sets it. iRacing gives third parties no way to prove that an account is yours. The proof available to us is the sim itself: the session YAML carries the player's customer ID (`DriverInfo.DriverUserID`, published as `player_user_id`) and their name.

So a user:

1. signs in to the desktop (Tauri) app with their iEngineer account;
2. joins an iRacing session.

The hub sees a live session from a client that belongs to that user and links the customer ID to them.

The client gets a lasting, revocable identity (OIDC with PKCE), not a one-off pairing code, so later features can use it (session ownership, camera control limited to your own sim).

## Non-goals

- **Requiring sign-in to publish telemetry or take camera commands.** An anonymous client works exactly as today.
- **Moving telemetry or camera control off Redis.**
- **Creating users from desktop sign-in.** The user must have signed in to the web app once.
- **Showing the link state inside the Tauri app.** The web app's user menu shows it.
- **Several iRacing accounts per user.**

## 1. Flow and boundaries

1. **Server address.** On the Tauri Setup page the user enters the server's address (its `api.publicUrl`) and presses **Sign in**.
2. **Discovery.** The app fetches `GET /api/v1/auth/desktop`, which answers `{ issuer, clientId }`. Nothing about Authentik is built into the exe.
3. **Sign-in.** The app opens the system browser to Authentik:
   - authorization code with PKCE (S256);
   - a loopback redirect, `http://127.0.0.1:<random port>/callback`;
   - then it exchanges the code for tokens.

   The refresh token goes into the OS keychain.

4. **Registration.** The app calls `PUT /api/v1/clients/<client_id>` with the access token as `Bearer`. The server records that this client belongs to the user.
5. **Linking.** When that client publishes a live session event, the hub links `player_user_id` and the player's `user_name` to the user (§4).
6. **Sign-out** in Tauri:
   - removes the registration;
   - revokes the refresh token;
   - clears the keychain.

**Boundaries.** Redis carries telemetry and camera control, unchanged. The client's identity calls (discovery, registering, unregistering) use the server's HTTPS API. AGENTS.md's "Redis is the only boundary" becomes that sentence.

**Replays.** A replay publishes under its own `replay-<uuid>` id, which is never registered. The server refuses to register a `replay-` id, and the linker ignores one.

## 2. Authentik and config

**Authentik**, set up once by the operator (step by step: `Docs/Engineering/authentik-desktop-provider.md`):

1. **Provider.** An OAuth2/OpenID provider with:
   - _Client type: Public_ (no secret; PKCE replaces it);
   - redirect URI matched by regex `^http://127\.0\.0\.1:\d+/callback$`;
   - scopes `openid profile offline_access` (the last one issues a refresh token).
2. **Application.** One named _iEngineer Desktop_, using that provider.

Its users and `sub` are the web app's, so the same person is the same user either way. The web app's provider stays confidential: its secret must never ship in the exe.

**Server config:**

- `auth.desktop` is optional: `{ issuer, clientId }`, both required when it is present.
  - `clientId` is the public provider's client ID.
  - `issuer` is that provider's issuer URL. Authentik gives each application its own issuer (`…/application/o/<slug>/`) by default, so it is not the web provider's issuer.
- When `auth.desktop` is unset:
  - `/auth/desktop` answers 404;
  - the desktop routes answer 404;
  - the Tauri app says _The server doesn't support desktop sign-in_.

## 3. Server: data, desktop auth and routes

### Data (one migration)

**`users`** keeps `iracing_id` (text, unique) and gains:

| Column                   | Type       | Meaning                                                  |
| ------------------------ | ---------- | -------------------------------------------------------- |
| `iracing_name`           | text, null | the driver name seen with the linked ID                  |
| `iracing_pending_id`     | text, null | the last sighting that could not be linked automatically |
| `iracing_pending_name`   | text, null | its driver name                                          |
| `iracing_pending_reason` | text, null | `different` or `taken`                                   |

Only the latest pending sighting is kept; a newer one replaces it.

**`clients`** (new):

| Column          | Type                                  |
| --------------- | ------------------------------------- |
| `client_id`     | text, primary key                     |
| `user_id`       | int, FK to `users`, on delete cascade |
| `registered_at` | timestamptz                           |

A client belongs to at most one user. Registering it from another account moves it: signing in on that install is the proof.

### `ClientRegistry` (`entities/client-registry.ts`)

- An in-memory `clientId → userId` map, loaded at startup.
- Writes go to PostgreSQL first, then the map, as the overlay store does. A failed write leaves the map unchanged.
- The session path reads only the map, so PostgreSQL stays off the live path.

### Desktop auth (`entities/desktop-auth.ts`)

- `jose` becomes a direct dependency. It is already installed through `openid-client`.
- Verification uses:
  - `createRemoteJWKSet` on the issuer's discovered `jwks_uri`;
  - `jwtVerify` with the issuer and `audience = auth.desktop.clientId`.
- The user is looked up by `sub`. An unknown `sub` gets 403, _Sign in to the web app first_. Desktop tokens never create users or touch the groups snapshot; the web sign-in stays their only writer.
- `requireDesktopUser` is middleware of its own, separate from the cookie strategy. A desktop token cannot open the web app, and a web cookie cannot register a client.

### Routes

| Route                              | Auth          | Answer                                                                    |
| ---------------------------------- | ------------- | ------------------------------------------------------------------------- |
| `GET /api/v1/auth/desktop`         | none          | `{ issuer, clientId }`, or 404 when unconfigured                          |
| `PUT /api/v1/clients/:clientId`    | desktop token | registers the client to the caller; `{ clientId, user: { displayName } }` |
| `DELETE /api/v1/clients/:clientId` | desktop token | removes it if the caller owns it; 204 either way                          |

Errors:

- `:clientId` must be a UUID (the Tauri client's `client_id`); anything else is 400, including a `replay-` id;
- a missing, invalid or expired token is 401;
- an unknown user is 403.

## 4. Linking in the hub

### Where it runs

`TelemetryIngest.sessionEvent` records every client's event before choosing the client that drives the store. Right after `recordClient`, it calls `iracingLinker.seen(clientId, event)` for every client, accepted or not.

`seen` returns at once. Its database work runs in the background, so the session path never waits on PostgreSQL.

### `IracingLinker` (`entities/iracing-linker.ts`)

It skips the event when:

- the event is not `active`;
- the client is `replay-*` or `legacy`;
- the client is not in the `ClientRegistry`;
- `player_user_id` is missing or not positive;
- it is the same `(clientId, iracingId)` as the last one handled for that client. Session events repeat on every YAML change, so there is one database round trip per sighting, not one per event.

The name is the `user_name` of the driver whose `user_id` equals `player_user_id`. It can be missing; the link happens without it.

### Rules

For user U and sighted ID X, in one transaction:

| U has          | X is owned by | Result                                                  |
| -------------- | ------------- | ------------------------------------------------------- |
| no ID          | nobody        | link X to U, store the name, clear any pending sighting |
| X              | U             | refresh the name if it changed                          |
| a different ID | nobody        | U keeps theirs; pending = X, reason `different`         |
| anything       | another user  | nothing changes; pending on U = X, reason `taken`       |

The unique constraint on `iracing_id` is the final judge: a unique violation in a race between two writers becomes `taken`.

**Failures.** A database error is logged and the dedupe entry is dropped, so the next session event retries. Ingestion, analysis and the dashboard carry on.

### Resolving a pending sighting

These are the web app's actions (§5):

- **Use this account:**
  - U takes X and its name;
  - X is removed from the user who had it, when the reason was `taken`. Running that iRacing account in a live session is the same proof they gave.
  - U's previous ID is dropped;
  - the pending sighting is cleared.
- **Dismiss** clears the pending sighting.
- **Unlink** clears U's `iracing_id` and `iracing_name`.

## 5. Web app

### API

The user DTO (`/api/v1/auth/me`) keeps `iracingId` and gains:

- `iracingName: string | null`;
- `iracingPending: { id: string; name: string | null; reason: 'different' | 'taken' } | null`.

Cookie-authenticated actions in `handlers/users.ts`, each answering with the updated user DTO:

| Route                                     | Does                                          |
| ----------------------------------------- | --------------------------------------------- |
| `POST /api/v1/users/me/iracing/accept`    | Use this account; 409 when nothing is pending |
| `DELETE /api/v1/users/me/iracing`         | Unlink                                        |
| `DELETE /api/v1/users/me/iracing/pending` | Dismiss                                       |

### User menu

`components/layout/user-menu.tsx` fetches the user again each time it opens, so a link the hub made shows up without a reload. Its iRacing row shows one of these:

- **Linked:** `Jane Doe · 123456` and **Unlink**, which asks to confirm.
- **Not linked:** _Sign in to the iEngineer desktop app and join an iRacing session to link your account._
- **Pending:** a dot in the warning colour on the avatar, and:
  - `different`: _Seen in iRacing as John Smith · 654321. Use this account instead of 123456?_
  - `taken`: _iRacing account 654321 (John Smith) is linked to another user. Running it in a session proves it's yours._

  Either one offers **Use this account** and **Dismiss**.

Race control's auto view already reads `user.iracingId`, so it works as soon as an account is linked.

## 6. Tauri app

### Config

- `AppConfig` gains `server_url` (default empty). It is edited on the Setup page and must be an `http` or `https` origin.
- Run `npm run types:generate` afterwards.
- `client_id` (UUID v4) is unchanged.

### Account module (`src-tauri/src/account/`)

New crates:

- `reqwest` with `rustls-tls` and `json`, so the MinGW cross-build needs no OpenSSL;
- `oauth2` for PKCE and the code exchange;
- `keyring` with the Windows and macOS native backends;
- `open` to launch the system browser. A Tauri plugin would pull a newer `tauri` into the lockfile, as the dialog plugin did.

Steps:

1. **Discover:**
   - `GET {server_url}/api/v1/auth/desktop`;
   - the issuer's `/.well-known/openid-configuration` (authorize, token and revocation endpoints).
2. **Sign in:**
   - bind `127.0.0.1:0`;
   - open the authorize URL with scopes `openid profile offline_access`, PKCE S256 and a random `state`;
   - accept one request on `/callback` and refuse a wrong `state`;
   - answer with a small page: _Signed in. You can close this tab._;
   - exchange the code;
   - give up after 5 minutes, or when the user presses Cancel.
3. **Keep:**
   - the refresh token in the keychain (service `iEngineer`, account = the server origin);
   - the access token in memory only.
4. **Register:** `PUT /api/v1/clients/{client_id}`. A token is used only here and at sign-out, never on the telemetry path.
5. **At launch:** with a stored refresh token, refresh, then register again. Registering is idempotent, so it also repairs a lost row.
   - `invalid_grant` → signed out, and the keychain entry is removed;
   - the server or issuer unreachable → _Can't reach the server_, with Retry.
6. **Sign out:** unregister (best effort), revoke the refresh token, and remove the keychain entry.

HTTP and the keychain sit behind traits, so the state machine is tested without either.

### Commands and events

- Commands: `account_status`, `account_sign_in`, `account_sign_out`.
- The app emits `account-changed` on every state change.

### Setup page: the Account section

It shows the server URL field and one of these states:

| State       | Shows                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| signed out  | _Not signed in_ → **Sign in**                                                                               |
| signing in  | _Waiting for the browser…_ → **Cancel**                                                                     |
| signed in   | _Signed in as Jane Doe_ → **Sign out**, and the hint _Join an iRacing session to link your iRacing account_ |
| unreachable | _Can't reach the server_ → **Retry**                                                                        |
| unsupported | _The server doesn't support desktop sign-in_                                                                |

## 7. Testing

### Server (Mocha, tagged)

- **Config:** the `auth.desktop` schema.
- **Desktop auth**, against a local test key and JWKS:
  - a valid token resolves the user;
  - a wrong audience, a wrong issuer, an expired token or a bad signature is 401;
  - an unknown `sub` is 403.
- **`ClientRegistry`**, with the DAO stubbed:
  - it loads at startup;
  - register writes the database, then the map;
  - re-registering moves the client;
  - unregister by its owner removes it, and by another user does nothing;
  - a failed write leaves the map unchanged.
- **`IracingLinker`:**
  - every row of §4's table;
  - every skip case;
  - the name lookup;
  - a unique violation becomes `taken`;
  - a failure clears the dedupe so the next event retries.
- **`TelemetryIngest`:** calls the linker for accepted and non-accepted clients.
- **Routes** (`callRouter`):
  - `/auth/desktop` with and without config;
  - `PUT` and `DELETE /clients/:id`: auth, id validation, `replay-` refused;
  - accept (including taking an ID from another user, and 409 with nothing pending), unlink, dismiss;
  - the DTO's new fields.
- **Integration**, on a disposable database: the migration, and a sighting → link → conflict → accept run.

### Frontend (Vitest)

- the user model's new fields;
- the user menu's linked, not-linked and pending states, and each action;
- refetching when the menu opens.

### Tauri

- **Rust:**
  - the `server_url` check;
  - parsing the discovery answer;
  - building the authorize URL (PKCE, `state`);
  - parsing the loopback callback, including a wrong `state`;
  - the account state machine.
- **Webview (Vitest):** the Account section's states.

### Browser

The harness with a stubbed issuer and JWKS:

1. A script plays the Tauri app: it mints a token and calls `PUT /clients`.
2. `npm run sim` publishes a live session under that client id.
3. The user menu shows the linked account.
4. A second sim run with another customer ID shows the pending sighting, and **Use this account** takes it.

The real Authentik sign-in from the Windows exe is the user's final check.

### Gates

- the server's typecheck and tests;
- the `packages/types` build;
- the frontend's typecheck, tests and build;
- `cargo test --lib`;
- `cargo check --lib --target x86_64-pc-windows-gnu`;
- the root lint.

## 8. Rollout

Branch `feat/iracing-account-link`, one commit per step, each green:

1. **Server identity:**
   - the migration and config;
   - `ClientRegistry`;
   - desktop auth;
   - the `/auth/desktop` and `/clients` routes.
2. **Linking:**
   - `IracingLinker` and its hook in `TelemetryIngest`;
   - the `/users/me/iracing` actions and the DTO fields.
3. **Frontend:** the user menu.
4. **Tauri:** the account module, its commands and the Setup section.
5. **Docs:**
   - this spec's status, results and deviations;
   - AGENTS.md: the boundary sentence and the Tauri account notes;
   - `apps/server/AGENTS.md`;
   - a new contract, `Docs/Specs/contracts/desktop-identity.md`, listed in AGENTS.md's contracts.

## Results

### End to end

A temporary harness ran the server's real pieces on a disposable database (migrated from empty, then dropped):

- `/auth/desktop`;
- `/clients`, behind the real `requireDesktopUser`;
- `/users`;
- `ClientRegistry`, `IracingLinker` and `TelemetryIngest`, fed by the session-event stream of a throwaway Redis (port 6390, no persistence).

A stub issuer signed the tokens with a local key and served its JWKS. Vite dev was proxied to the harness, with headless Chrome at 1440 px.

| Step                                                              | Result                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /clients/<uuid>` without a token / with another audience     | 401 / 401                                                                                                                       |
| a token for a `sub` that never signed in to the web app           | 403 `Sign in to the web app first`                                                                                              |
| a `replay-<uuid>` id                                              | 400                                                                                                                             |
| Jane's token                                                      | 200 `{ user: { displayName: "Jane Doe" } }`                                                                                     |
| `npm run sim -- --client-id <Jane's>` (player 1000)               | `linked`, one database write for the run; the menu shows `Sim Driver · 1000` and Unlink                                         |
| the same rig with `--player-id 2000`                              | `different`: the dot on the avatar, the menu asks to use 2000 instead of 1000; **Use this account** links 2000 and the dot goes |
| John's rig, registered with John's token, with `--player-id 2000` | `taken`: John's pending sighting is 2000; Jane keeps it                                                                         |
| Unlink, then confirm                                              | the dialog closes; the menu shows the hint for linking an account                                                               |

There were no page errors. Screenshots: the linked menu, and the pending card with the dot.

### With Authentik

Confirmed by the user on 2026-12-17. The desktop app connected through a real Authentik provider, set up as in `Docs/Engineering/authentik-desktop-provider.md`.

### Tests

- **Server:** 2497, up from 2400 (97 new):
  - the desktop config;
  - `ClientDao` and `ClientRegistry`;
  - `DesktopTokenVerifier` against real signed tokens: audience, issuer, expiry, signature, no subject, discovery retries;
  - `requireDesktopUser`;
  - the `/auth/desktop`, `/clients` and `/users/me/iracing` routes;
  - every `noteIracing` and `acceptIracing` rule;
  - `IracingLinker`'s rules and skips;
  - the ingest hook;
  - the DTO fields.
- **Server integration** (`test/integration/iracing-link.test.ts`), 9 tests on a disposable database:
  - the migration;
  - registration that moves, is owner-only, and is dropped with the user;
  - link → same → different → taken;
  - accept moving a taken account;
  - unlink and dismiss;
  - linking through a session event.
- **Frontend:** 1094, up from 1070 (24 new):
  - the user model;
  - the service's refresh and actions;
  - `IracingAccount` in each state and on failure;
  - the menu: the refetch on open, the dot, and Unlink behind its confirmation.
- **Tauri, Rust:** 53 new, which pass:
  - PKCE against RFC 7636's example;
  - the authorize URL;
  - callback parsing;
  - the loopback listener: favicon, cancel, timeout;
  - every response parser;
  - the `AccountService` state machine with fakes;
  - the server URL rule.

  `cargo check --lib --target x86_64-pc-windows-gnu` passes, and `cargo build --release --target x86_64-pc-windows-gnu` links the exe.

- **Tauri, webview:** 35, up from 21 (14 new): the Account section's states and buttons, and the server URL rule.

## Deviations

- **PKCE is hand-written, not the `oauth2` crate.** That crate pins its own `reqwest`, which would duplicate the HTTP client. The verifier, the S256 challenge and the form posts are about 30 lines, checked against RFC 7636's example.
- **Two more commands, and more states.**
  - `account_cancel_sign_in` and `account_retry` back the Cancel and Retry buttons.
  - `AccountStatus` adds `noServer` (no address saved yet).
  - `signedOut` carries the reason a sign-in ended, e.g. _Sign in to the web app first_.
- **Sign-in uses the saved address.** The Account section sits in the Connection tab and asks to save an edited server URL before signing in. The server URL is stored as its origin, and saving a new one checks that server's sign-in.
- **`requireDesktopUser` can answer 503.** It does so when the provider's discovery or JWKS cannot be reached, so the client shows _unreachable_ rather than signing out.
- **`noteIracing` also answers `no_user`.** That covers a client registered to a user who has since been deleted; nothing is written.
- **No `packages/types` change.** The DTO's new fields are read by the frontend's own user model, and the desktop calls are Rust. Nothing new is shared.
- **The simulator gained `--player-id`,** for the conflict check.
- **A Windows debug build does not link.** `cargo build --target x86_64-pc-windows-gnu` (debug) fails with MinGW's `export ordinal too large` on the `cdylib`. A debug DLL exports more than 65,535 symbols, and the new crates add to them. The release build, which `build-windows-push.sh` makes by default, links. This change did not check whether `--debug` linked before it.
