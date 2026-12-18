# Design: Redis credentials issued to each signed-in client

**Status:** Implemented 2026-12-17 (see Results).
**Scope:** `apps/server` (per-client Redis users, the registration reply), `apps/tauri-client` (connecting with issued credentials), `infra/redis` (unchanged rules, checked against the server's).
**Builds on:**

- `Docs/Specs/iracing-account-link.md`: desktop sign-in and `PUT /api/v1/clients/:id`;
- `Docs/Specs/session-bindings.md`: the Redis ACL in `infra/redis/start.sh`.

## Intent

Redis now needs a user and password. Today a racing PC is set up by pasting the shared `iracing-client` password into the app, so the password has to be handed to everyone who runs a client, and revoking one person means changing it for all.

Instead, the server gives each signed-in client its own Redis user and a fresh password at every registration. A user only ever signs in. Nobody handles a Redis password, and signing out cuts that one client off.

## Non-goals

- **Per-client streams** (`iracing:*:<clientId>`) and origin guaranteed by Redis. The per-client user is the hook for them, later.
- **Signed telemetry.**
- **TLS to Redis.** `redis.clientUrl` may already be `rediss://` where the deployment provides TLS.
- **Removing the shared `iracing-client` user.** It stays for the simulator and development tools. `start.sh` creates it only while `REDIS_CLIENT_PASSWORD` is set, so production can leave it out.

## Decisions

- **Credentials ride the registration reply.** `PUT /api/v1/clients/:id`, which the app calls at every sign-in and launch, creates or rotates the client's Redis user and answers with its credentials.
- **A new password at every registration.** A leaked password works only until the next launch, and the server stores only its hash.
- **The shared user is for development only.** Its password lives in `.env`, for the simulator, the fake camera client and local testing. Distributed apps never get it.
- **The app has no Redis URL setting.** It must be signed in to publish anything.
- **Same rules as today.** A per-client user gets the shared user's rules on the shared streams.

## 1. Server

### Config

`redis.clientUrl` (optional) is the address racing PCs use to reach Redis: `redis://homelab:6379`, or `rediss://` for TLS. It carries no credentials, so a URL with a user or password is refused at startup.

The server's own `redis.url` is often internal (`redis://redis:6379` in Compose), so it cannot be reused. When `redis.clientUrl` is unset, registration answers `redis: null`.

### One Redis user per client

- **Name:** `client-<clientId>`.
- **Rules:** `CLIENT_ACL_RULES` in `src/entities/client-credentials.ts` holds them. A test checks that the shared `iracing-client` user in `infra/redis/start.sh` has the same rules:

  ```
  resetkeys resetchannels -@all +ping +auth +hello +client|setinfo +client|setname ~iracing:* +xadd +setex +set +xpending (+subscribe +unsubscribe &camera:command) (+publish &camera:ack)
  ```

- **Password:** 32 random bytes, base64url.

### Migration

`clients.redis_password_hash`: text, null. It holds the SHA-256 (hex) of the client's current password, and is null for a client registered before this change.

### `PUT /api/v1/clients/:id`

1. Generate a password.
2. Register the client and store the password's hash, in one write (the database first).
3. Run `ACL SETUSER client-<id> reset on >password <rules>` on the server's command connection.
4. Answer:

   ```json
   {
     "clientId": "6f1c…",
     "user": { "displayName": "Jane Doe" },
     "redis": { "url": "redis://homelab:6379", "username": "client-6f1c…", "password": "…" }
   }
   ```

   `redis` is null when `redis.clientUrl` is unset; then step 3 is skipped and no hash is stored.

A failed `ACL SETUSER` answers **503** `{ "message": "Redis credentials could not be issued" }`. The app retries, and the stored hash lets the rebuild restore the user.

### `DELETE /api/v1/clients/:id`

The owner's request removes the row, then runs `ACL DELUSER client-<id>`. Redis closes that user's open connections, so the client stops publishing at once. A failed `DELUSER` is logged; the next rebuild removes the user.

### Rebuild

Users created with `ACL SETUSER` live only in Redis's memory, and `start.sh` regenerates the ACL at every container start. So `ClientCredentials.rebuild()` runs at server start and on every `ready` of the command connection (after a reconnect):

1. **Restore.** For every registered client with a hash: `ACL SETUSER client-<id> reset on #<hash> <rules>`. Redis accepts the stored hash in place of a password, and clients reconnect with the passwords they hold.
2. **Prune.** `ACL USERS` lists every user; each `client-*` user without a registered client is deleted with `ACL DELUSER`. The server's own user, `iracing-client` and `default` are never touched.

All of it is sent in one pipeline. A failure is logged and retried on the next `ready`.

### Units

- **`ClientCredentials`** (`src/entities/client-credentials.ts`):
  - `issue(clientId)` → `{ username, password, hash }`;
  - `apply(clientId, password)`;
  - `revoke(clientId)`;
  - `rebuild(hashes)`.

  The Redis commands go through `app.redis.command`.

- **`ClientRegistry.register`** gains the hash.
- **`ClientDao`** gains `findAllWithHashes()` for the rebuild.

## 2. Tauri app

### Config

`AppConfig.redis_url` is removed. An old `config.json` still loads, since unknown keys are ignored and dropped on the next save. The connection details live **in memory only**: the server issues new ones at every launch, so nothing is stored, not even in the keychain.

### Getting credentials

- **Signed in.** The registration reply's `redis` becomes the connection URL `redis://client-<id>:<password>@<host>:<port>`, with the user and password percent-encoded. It is sent on the existing `redis_url_watch_tx` whenever the account reaches `SignedIn`, through `restore` at launch or a fresh sign-in.
- **Signed out.** Signing out sends an empty URL.
- **`redis: null`.** No URL is sent. The status explains: _The server has no Redis address for clients_.
- **Server unreachable at launch.** No credentials, and nothing publishes until **Retry** succeeds. A running app keeps its connection through a later server outage, since Redis keeps authenticated connections open.

### Supervisor

`redis/supervisor.rs` treats an **empty URL as idle**: no connection attempts, no backoff and no error logs until a URL arrives. The publisher status reads "Not signed in".

### Secrets out of view

- Log lines show the host and username, never the connection URL.
- `PublisherStatus.redis_url` becomes `redis_target` (`homelab:6379 as client-6f1c2d4e…`), and the Live view and Debug panel show it.
- `npm run types:generate` regenerates the TS type.

### Setup (Connection tab)

- The Redis URL field and the **Test Redis** button are removed.
- The **Account** section comes first; signing in is how the app gets its connection.
- A read-only **Telemetry** line shows the connection badge, the target host and the username.
- `check_redis` takes no argument and checks the current in-memory connection.

### Replay

A replay publishes through the same connection, so the Replay tab needs sign-in. Signed out, it says _Sign in on the Connection tab to publish a replay_.

## 3. Development

- The simulator, `scripts/fake-camera-client.mjs` and other tools connect as the shared `iracing-client` user through `REDIS_URL`, with the password from `.env`.
- `.env.example` says so, and that racing PCs need no Redis password.

## 4. Testing

### Server (Mocha, tagged)

- **The rules:** `CLIENT_ACL_RULES` matches the `iracing-client` rules parsed from `infra/redis/start.sh`.
- **`redis.clientUrl`:** a URL with credentials is refused.
- **`ClientCredentials`:**
  - `issue` gives a 43-character password and its SHA-256;
  - `apply` and `revoke` send the expected commands;
  - `rebuild` pipelines `SETUSER … #<hash>` for each client and `DELUSER` for stale `client-*` users;
  - `rebuild` leaves other users alone;
  - `rebuild` logs a failure and retries on `ready`.
- **Routes:**
  - `PUT` stores the hash, then applies the user, in that order;
  - `PUT` answers `redis`, or `redis: null` when unconfigured;
  - `PUT` answers 503 on an ACL failure;
  - `DELETE` revokes only for the owner, after removing the row.

### Integration

A disposable database and a throwaway `redis-server` running `start.sh`:

1. Register, then connect as the client: `XADD` is allowed and `HSET hub:*` is denied.
2. Register again: the old password fails and the new one works.
3. Unregister: the open connection is closed.
4. Restart Redis: the rebuild restores the user, and the client reconnects with its password.

### Tauri

- **Rust:**
  - building the URL, with special characters encoded;
  - the supervisor idling on an empty URL;
  - the account service sending the URL on `SignedIn` and an empty URL on sign-out;
  - `redis: null`;
  - the redacted target.
- **Webview:**
  - Setup without the Redis field;
  - the Telemetry line;
  - Replay refusing while signed out.

### End to end

The stub provider, a throwaway Redis running `start.sh`, and a client registered through the real route:

1. connect with the issued credentials and publish;
2. unregister and see the connection closed;
3. restart Redis and see it recovered.

A racing PC running the Windows exe is the user's check.

### Gates

- the server's typecheck and tests;
- `cargo test --lib`;
- `cargo check --lib --target x86_64-pc-windows-gnu`;
- the Tauri webview's typecheck and tests;
- the root lint.

## 5. Rollout

Branch `feat/client-redis-credentials`, one commit per step, each green:

1. **Server:**
   - `redis.clientUrl`;
   - the migration;
   - `ClientCredentials` and the rebuild;
   - the route reply and `DELETE`.
2. **Tauri:**
   - credentials from registration;
   - `redis_url` removed;
   - the idle supervisor;
   - the redaction;
   - Setup and Replay.
3. **Docs:**
   - this spec's results;
   - `contracts/desktop-identity.md`: the `redis` reply and the 503;
   - `redis-streams.md` and `camera.md`: who may connect;
   - AGENTS.md: racing clients connect only with server-issued credentials, and the shared user is for development;
   - `.env.example`.

**Deployment:** set `redis.clientUrl` to the address racing PCs use. A racing PC then needs only the server address and a sign-in. To reach Redis from outside the LAN through Nginx Proxy Manager, see `Docs/Engineering/nginx-proxy-manager-redis.md`.

## Results

Implemented on `feat/client-redis-credentials` in the three planned commits.

### Verified

- **Server:** typecheck; 2664 Mocha tests, among them the rules-equal-`start.sh` check, `ClientCredentials` and the routes. Also the 5 integration tests against a disposable database and a throwaway Redis running `start.sh`: publish allowed and `hub:*` denied; the old password refused after re-registering; unregistering closes the connection; the rebuild restores a lost user and prunes a stale one.
- **Tauri:**
  - 184 Rust tests (the Redis ones against a throwaway Redis);
  - `cargo check --lib --target x86_64-pc-windows-gnu`;
  - the webview's typecheck and 41 Vitest tests;
  - the root lint.
- **End to end:** the real server with `redis.clientUrl`, the stub provider and a throwaway Redis running `start.sh`, with the client registered through `PUT /api/v1/clients/:id`:
  1. The reply carried the credentials, and the database held only the 64-character hash.
  2. The simulator published as `client-<id>`; the server ingested the session and bound the owner to it.
  3. That user got `NOPERM` writing `hub:*` and publishing `camera:command`.
  4. `DELETE` removed the user and closed its connection, so the stream stopped growing.
  5. Registering again gave a new password, and the old one got `WRONGPASS`.
  6. After a Redis restart, the server's `ready` rebuild restored the user, and the held password connected.
- **Not yet verified:** the Windows exe on a racing PC.

### Deviations

- **Units.** `issue()` takes no id and returns `{ password, hash }`; the route builds the username with `usernameOf`. `ClientCredentials` takes `hashes` as a dependency (`ClientDao.findAllWithHashes`), so `rebuild()` has no argument. The rebuild is two round trips, not one pipeline: the restore with `ACL USERS`, then the deletions, which depend on that reply.
- **App credentials.** `AccountService` keeps the last issued credentials privately and hands them over once, through `take_issued()`, instead of returning them with each status. `AccountStatus` never carries the password.
- **`redis: null`.** The app sends an empty URL, the same as signed out, instead of leaving the last one, so a server that drops `redis.clientUrl` stops the client.
- **Encoding.** `url::Url::set_password` leaves `%` unescaped, so the username and password are percent-encoded (every non-alphanumeric) before being set. The Redis crate decodes them back; a test checks this.
- **TLS.** The Redis crate gained `tokio-native-tls-comp` (SChannel on Windows, as reqwest does), since it could not open a `rediss://` URL without it.
- **Replay.** `replay_start` refuses without a connection as well, besides the tab's sign-in message.
- **Setup.** The Telemetry line lives in the account section, which owns the account status. The Live view shows `redisTarget` under its pills; the Debug panel is unchanged, since it never showed the URL.
- **Tests that need Redis.** The Rust tests read `REDIS_URL` (`redis::test_redis_url()`), which must name a Redis without ACL users.
- **Development tools.** ioredis runs `INFO` as a ready check, which the client rules refuse. The simulator and fake camera client log a warning and work.
