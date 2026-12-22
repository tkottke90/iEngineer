# Design: Release and deployment

**Status:** Draft, awaiting approval.
**Scope:** `apps/server` (image, version endpoint, version gate), `apps/frontend` (served from the server), `apps/tauri-client` (installers, updater, mismatch display), `infra/`, `.github/workflows/`, `.agents/skills/release/`, `AGENTS.md`.
**Builds on:** `Docs/Specs/contracts/desktop-identity.md`, `Docs/Specs/client-redis-credentials.md`, `Docs/Specs/server-migration-gate.md` (which defers the image to this work).

## Intent

`apps/server` and `apps/frontend` have replaced the hub in code, but nothing builds or ships them: there is no server image, compose still builds the hub, and the Tauri client produces only a raw exe on pushes to `main`. This design makes one version tag produce everything a user installs, and keeps a racing PC and a server from running incompatible versions.

The owner runs the server on a homelab (pulling from a private Zot registry) and wants others to be able to download the same thing as a tar.

## Goals

- One tag, one release, two kinds of artifact attached: the server image as a tar, and the Tauri client as `.msi` and `.exe` installers.
- The same image pushed to the owner's Zot registry.
- A Tauri client that tells the user a newer release exists and installs it on a button press. It never updates by itself.
- A client on a different **major** version than the server sends no accepted data and says so clearly.
- The frontend is served by the server from `public/`; one image, one origin.
- `compose` deploys everything the server needs, with the server config bind-mounted next to it for the user to edit.
- A `release` skill that carries the owner's usual process (bump, preflight, tag, watch CI) and stops to recommend a major bump when it finds a breaking change.
- The versioning policy is written in `AGENTS.md`.

## Non-goals

- Silent or automatic client updates.
- macOS or Linux client installers (the client is Windows-only by design).
- Multi-arch images, image signing, SBOMs.
- A version-skew story for the minor or patch level: they are compatible by definition (see policy).
- Releasing individual packages; there is one version for the whole repo.
- Prerelease versions (`1.1.0-rc.1`). Versions are plain `X.Y.Z`: WiX accepts only numeric prerelease parts, and the updater compares semver. Dry-run and `-test-N` tags point at the normal root version and change no files.

## Anti-goals

- Local credentials publishing artifacts. CI builds and uploads every artifact; the skill only prepares, tags, and creates the Release (its notes) with `gh`, as in the owner's template.
- A mismatch that fails silently: a locked-out client with no explanation is a failure even if the gate works.
- A server upgrade that leaves old clients sending data into the new server.

## Versioning policy (to be written into `AGENTS.md`)

One version covers the server, the frontend and the client (**lockstep**). Format `MAJOR.MINOR.PATCH`.

| Part      | Use                                                                                                     | Compatibility                   |
| --------- | ------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **MAJOR** | A breaking change: an older client or server cannot work with this one, or an upgrade needs user action | Enforced: a mismatch is refused |
| **MINOR** | Features and changes that break nothing                                                                 | Not enforced                    |
| **PATCH** | A quick fix to the same version: a missing dependency, an unexpected failure                            | Not enforced                    |

Breaking means any of: a non-additive change to a contract in `Docs/Specs/contracts/` (Redis payloads, camera, browser feed, APIs); a migration that drops or renames something an older server version reads; a removed or renamed key in the server config (which the user edits by hand now); a change to the client's Redis ACL that the old client cannot meet.

The first release is **1.0.0**. Under `0.x` the major is always 0, so the gate could never fire.

## 1. Version source and sync

- The root `package.json` `version` is the single source. The release script writes it, and syncs `apps/*/package.json`, `apps/tauri-client/src-tauri/tauri.conf.json` and `apps/tauri-client/src-tauri/Cargo.toml` (and `Cargo.lock`'s own entry).
- A CI check fails when any of these disagree, so a hand edit cannot drift.
- The server reads its version from its `package.json` at start (`src/version.ts`), and the frontend gets it from `GET /api/v1/version`, not from a build constant, so the image and the page cannot disagree.
- The Tauri client reads its version from Tauri's package info.

## 2. The version gate

All of this keys on the **major** number.

**Wire.** Add `_client_version` (the client's full version string) to every live and session telemetry entry, beside `_client` (`redis-streams.md`). Those entries are free-form columns, so no generated type changes. A telemetry entry with none is treated as major 0 and refused.

> **Built differently (2026-12-19):** the events (`client_id` payloads) and the presence value do not carry a version. The router keeps the verdict of a client's latest telemetry frame and drops that client's events while it is refused, so nothing needed a generated-type change. Presence is unchanged.

**Endpoint.** `GET /api/v1/version`, unauthenticated: `{ "version": "1.4.2", "major": 1 }`. The frontend and the client both use it.

**Registration.** `PUT /api/v1/clients/:clientId` takes the client's version (`X-Client-Version` header; builder's choice if a body field fits better). On a major mismatch it answers **409** `{ message, details: { code: "version_mismatch", serverVersion, clientVersion } }`, issues no credentials, and does not register. Registration runs at every launch and every sign-in, so a client learns of a mismatch as soon as it starts. Update `desktop-identity.md`.

**Consumer.** The stream consumer drops entries whose `client_version` major differs from the server's, counts them per client, and logs once per client per episode. The dashboard's client presence marks such a client `version_mismatch`. This is the second line of defence for a client that registered before the server changed.

**Restart with a new version.** The server records its version in Redis (key under the server's `keyPrefix`, e.g. `<prefix>:server-version`). At startup, before the consumers start (the same place `ClientCredentials.rebuild()` runs):

1. Read the stored version. If it is missing, store the current one and do nothing else (first start; nothing is connected).
2. If it differs from the current version at all (any part), **disconnect every client**: clear the stored password hash of each registered client (`clients.redis_password_hash`), delete the `client-*` Redis users, which closes their connections (`ACL DELUSER` drops them), and store the new version.
3. Clearing the hashes matters. `rebuild()` restores users from them, so without that the client would reconnect with its old credentials and never see the new version.

The version in `package.json` changes only when a release is cut, so a developer's local Redis sees this only after pulling a release commit. The simulator and fake camera client use the shared `iracing-client` user, which is not touched. This is deliberately on any version change, not only a major one: re-registration is cheap and idempotent (clients do it at every launch), and it makes every client re-learn the server's version.

**Client behaviour on losing its Redis credentials.** New: when the Redis supervisor's connection is refused for authentication (wrong password, user gone), the client re-runs registration instead of retrying forever with dead credentials. Registration then either succeeds (new credentials, reconnect) or answers 409 (show the mismatch).

**Mismatch display (client).** A banner, and the status area, say: this app is `X`, the server is `Y`, telemetry is not being sent, and which side to update. If the client's major is older, the update button (section 4) is the offered action. If the server's is older, the message says the server needs updating. While mismatched, the client publishes nothing.

> **Built differently:** the client does not poll `/api/v1/version`. A server restart on a new version revokes the credentials, the client re-registers, and registration answers 409 with the server's version, so the banner needs no polling. `/version` stays for the web app and for the updater's major warning.

**Frontend.** The web app reads `/api/v1/version` only for its footer/about; the web app and server are one image, so they cannot mismatch.

## 3. Image, serving and compose

**Image** (`apps/server/Dockerfile`, multi-stage):

- Build stage builds `packages/types`, `apps/frontend` and `apps/server`, with the `NPM_TOKEN` secret for the private `@tkottke90` scope (as the hub's Dockerfile does) removed before the layer is kept.
- Runtime stage: the server's `dist/`, production `node_modules`, `prisma.config.ts`, `migrations/`, `src/prisma/contract.json` (the migration gate needs these, per `server-migration-gate.md` §2), and the frontend's `dist` copied to the server's `public/`. `public/index.html` in the repo is a placeholder; the image replaces it.
- Runs as non-root, `HEALTHCHECK` on `/healthz`, `npm start` (the gate, then the server).
- The Docker `ARG`/label `org.opencontainers.image.version` carries the version.

**Serving.** The server already serves `public/` with `express.static`. Add the SPA fallback: a GET that is not `/api`, `/ws`, `/o` or a file serves `index.html` (the frontend's `CLIENT_ROUTES` already encodes the `/api` exclusion). Unknown `/api` paths keep their JSON 404.

**Compose** (`infra/docker-compose.yml`, also attached to each release as `docker-compose.yml`):

- Services: `redis` (with the ACL setup in `infra/redis/start.sh`), `postgres`, `server`. The `hub` service is removed.
- `server` uses the image (`image:` with the tag, `build:` kept for local use), depends on healthy redis and postgres, waits on the gate, exposes 3000, and keeps the healthcheck.
- **Config:** a `./config` directory next to the compose file is bind-mounted into the container and `CONFIG_DIR` points at it. The release ships an example config file in it. The user edits the file and restarts the container. Secrets (database password, Redis password, OIDC secret) come from the config or the compose `.env`, not from the image.
- Data volumes for postgres and redis as now.

## 4. The Tauri client: installers and updates

**Installers.** The client builds `.msi` (WiX) and `.exe` (NSIS) on a Windows runner with `tauri-action`. `bundle.icon` is empty today; add an icon set (including `.ico`), since the Windows bundlers need it. `bundle.targets` becomes `["msi", "nsis"]` instead of `"all"`.

**Downloads from the web app.** The **Get client** page offers the installers of the server's own version, which the server streams from the Release (`client-download.md`).

**Updater.** `tauri-plugin-updater` and `tauri-plugin-process`.

- Endpoint: `https://github.com/tkottke90/iengineer/releases/latest/download/latest.json`. The repo is public, so no auth is needed.
- `latest.json` and the update signatures are produced by `tauri-action` when `createUpdaterArtifacts` is on. The signing keypair is generated once; the private key and its password are Actions secrets, the public key is in `tauri.conf.json`.
- The app checks at launch and then every few hours, and on demand from the UI. No update is ever installed without a button press.
- When a newer version exists, the UI shows "Version X is available" with release notes and an **Install** button: download, install, relaunch.
- **Major warning:** if the new version's major differs from the server's (from `/api/v1/version`), the button still works but the text warns that the client will not be accepted until the server is updated.

## 5. The release pipeline and skill

**Workflow** `.github/workflows/release.yml`, on `push: tags: ['v*']`, calling the same `bin/release.sh` phases the skill uses:

1. `detect-dry-run`: a tag matching `-(dry-run|test)-[0-9]+$` builds and tests but publishes nothing.
2. `verify-tag-version`: the tag must equal `v` + the root version, and every synced file must agree.
3. `build-guard`: `npm run build`, typecheck, lint, tests.
4. **Image job** (real tags): build, `docker save` to `iengineer-server-<version>.tar` (gzip), upload to the Release, and push to Zot as `:<version>`, `:<major>.<minor>` and `:<major>`. `:latest` on every real tag. The most visible step, the Zot push, runs last. Zot host and credentials are Actions secrets/variables.
5. **Client job** (real tags, Windows runner): `tauri-action` builds the MSI and NSIS exe, signs the updater artifacts, uploads the installers, signatures and `latest.json` to the Release.
6. Upload `docker-compose.yml` and the example config.

The skill creates the Release with the changelog as its notes (the updater shows these notes to users); CI never creates or edits it. Uploads retry briefly, since the Release exists only moments before the tag build finishes, and are idempotent (`--clobber`) so a failed run can be re-run. The existing `build-windows.yml` stays as a manual (`workflow_dispatch`) build and loses its push trigger.

**The skill** (`.agents/skills/release/SKILL.md`, with `bin/release.sh`), adapted from the owner's template:

- Profile: `RELEASE_BRANCH=main`, `TAG_PREFIX=v`, version synced as in section 1, `BUILD_CMD` is the repo gates, `AUDIENCE` is people running the server and the Windows client, `ARTIFACTS` as above, `CI_WORKFLOW=.github/workflows/release.yml`.
- The same ordering as the template: preflight, build guard, bump, changelog, **explicit confirmation**, publish, then monitor the CI run (`gh run watch`) and report which artifacts attached.
- **Breaking-change detection** (new): after the bump is chosen and before it is applied, the skill diffs the range since the last tag against the breaking list in the versioning policy (contracts, migrations, config keys, client ACL). If it finds a candidate, it **pauses**, lists each with the file and why, and recommends a major bump. The user can accept, or override with a reason, which goes in the changelog. It also warns when the user asked for patch or minor and the range contains a feature or a breaking candidate.
- `pkg-info`, `bump-version` and `verify-tag-version` implement the sync in section 1.

## 6. Approaches considered

| Decision           | Chosen                                                          | Rejected, and why                                                                                                              |
| ------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Version gate       | Registration refusal, consumer drop, `/version`, restart revoke | Registration only (misses a client already connected); wire only (the client cannot learn why, so it cannot show the mismatch) |
| Update feed        | GitHub Release `latest.json`, signed                            | Proxy through the server: more to maintain for no gain on a public repo                                                        |
| Update behaviour   | Notify, install on a button press                               | Automatic: would move a client ahead of its server into a mismatch                                                             |
| Version scope      | One lockstep version                                            | Per-app versions: a skew matrix nobody wants to test                                                                           |
| Restart disconnect | On any version change, revoke credentials and kill connections  | Kill connections only: the client reconnects with the old credentials and never re-checks                                      |

## Calls made without being asked

- Lockstep version, first release 1.0.0.
- `docker-compose.yml` and an example config attach to each release.
- The restart disconnect runs on any version change (not only a major), and a missing stored version is not a change.
- The client re-registers when Redis refuses its credentials.
- `build-windows.yml` becomes manual-only.
- The Install button warns, rather than blocks, when the new major differs from the server's.

## Left to the builder

- The exact header or body field that carries the client version at registration.
- The config file's name and the example's contents (the config manager's file naming decides).
- Zot image path and the secret names.
- Phase order and commit boundaries. The natural order: version sync and gate, image and compose, pipeline and skill, updater and mismatch UI.
- Test plan. The gate and the restart revoke need integration tests with Redis; the updater is checked against a real release from a `-test-` tag.

## Build notes (deviations)

- The release attaches one deploy kit tar (compose file + example config) instead of separate files.
- `tauri.conf.json` holds a placeholder updater public key. `bin/release.sh updater-key` fails a real release while it is there; dry-run tags skip it.
- Adding `tauri-plugin-updater` moved `tauri` from 2.11.3 to 2.12.7 in `Cargo.lock`. Untested on Windows.
