# Design: The client's version in Preferences

**Status:** Implemented 2026-12-24 (see Results).
**Scope:**

- `apps/server`: one nullable column on `clients`, written at registration and returned by the user's clients route.
- `apps/frontend`: a Version column (table) and line (cards) in Preferences → General → Desktop clients.
- Docs: `contracts/desktop-identity.md`, `preferences.md`.

**Builds on:** `release-deployment.md` §2 (the `X-Client-Version` header and the major gate), `preferences.md` §1–2 (the clients list), `contracts/desktop-identity.md`.

## Intent

A user, or whoever supports them, can see which version of the desktop app each registered PC runs, next to the server's version. Today registration receives the version, checks its major and discards it, so a client that never shows the update key (or is stuck on an old release) cannot be told from one that is current.

## Non-goals

- **Flagging "behind the server" or "update available".** The version is shown as text. A comparison against the server version is a follow-up.
- **The version from telemetry (`_client_version`).** Registration runs at every launch and sign-in, so it is current enough, and it does not depend on the client publishing.
- **Any change to the major gate.** Refusal still happens before anything is stored.
- **Client-side changes.** The app already sends the header.

## Decisions

- **Source:** the `X-Client-Version` header at `PUT /api/v1/clients/:clientId`, the one place the server already reads it.
- **Overwritten on every registration**, so the stored value follows upgrades.
- **Null means unknown**, not "old": rows from before this ships have no value until their app next registers.
- **Additive:** a new optional response field and a nullable column break no older client or server, so this is a MINOR change (`AGENTS.md`, Versioning).

## Server

### Schema (one migration)

| Column                   | Type             | Meaning                                                               |
| ------------------------ | ---------------- | --------------------------------------------------------------------- |
| `clients.client_version` | `text`, nullable | The version the client sent when it last registered; null is unknown. |

Added like `redis_password_hash` (`migrations/app/20261217T1805_client_redis_password`): an `addColumn` operation on a new contract snapshot.

### Registration

- `handlers/clients.ts` already reads the header and refuses another major with 409 before any write. After that check it passes the version on: `clients.register(clientId, user.id, redisPasswordHash, clientVersion)`.
- `ClientRegistry.register` and `ClientsDao.register` take the version and write it in both the `create` and the `update` of the upsert, with `registeredAt` and the hash.
- The value is stored only when it is a plain `MAJOR.MINOR.PATCH` (`/^\d+\.\d+\.\d+$/`); anything else, including a header that merely starts like one, is stored as null. The gate has already established the major, so this only keeps junk out of the column and the page.

### The route

`GET /api/v1/users/me/clients` answers `{ clients: [{ clientId, registeredAt, lastSeenAt, connected, clientVersion }] }`. `clientVersion` is a string or null. Order and the other fields are unchanged.

## Web app

- `services/user-clients.service.ts`: `UserClient` and `ClientJson` gain `clientVersion: string | null`, mapped as is.
- `routes/preferences/clients-list.tsx`:
  - the table gets a **Version** column between Registered and Status;
  - the mobile cards get the version on the "Registered …" line: "Registered 12 Dec 2026 · v1.3.0";
  - both show `v1.3.0`, or `—` when null, with the tooltip "Not known until the app next signs in" on the dash;
  - the 10 s reload already keeps it current.
- A pure helper `versionText(clientVersion)` beside `statusText` and `registeredText`, so the format is tested without rendering.

## Error handling

- A failed write at registration already fails the registration with the existing `ClientError` ("database is unavailable"); the version adds no new failure.
- A database outage never touches the live path: the column is read only by the preferences route.

## Tests

- Server:
  - `clients.dao.test.ts`: register stores the version; registering again with a newer one overwrites it; a registration without one stores null.
  - `clients.test.ts` (handler): the header's version reaches the registry; a non-version suffix such as `1.3.0-rc.1` stores null; a different major still answers 409 and stores nothing.
  - `users.test.ts`: `GET /me/clients` returns `clientVersion`, null for a row that has none.
- Web app, `clients-list.test.tsx` and the service test: the Version column and card line; `—` for null; `versionText`.
- The e2e suite needs no change; check its Preferences page object does not assert the exact column set.

## Docs to update

- `contracts/desktop-identity.md`: the list response gains `clientVersion`, and the registration section says the version is stored.
- `preferences.md`: the `clients` schema table gains `client_version`; §1's route response and §2's table and cards description gain the version.

## Open questions

None. The follow-up (comparing against the server version and offering an update hint) is deliberately left for its own spec.

## Results

- Migration `20261224T1449_client_version` adds `clients.client_version`; registration stores it through `cleanVersion` (`src/version.ts`), and `GET /me/clients` returns it.
- Preferences → Desktop clients shows a Version column (table) and `· vX.Y.Z` on the cards; `—` while unknown.
- The server's integration suites were run against a scratch `_test` database with the migration applied. Two persistence tests (`session_start` identity, race-event paging) fail the same way on `main` and are unrelated.
