# Plan: OBS connection and manual switching

Design: `Docs/Specs/obs-connection.md`.

Each task is one commit with its tests. Write the test first. Tasks run in order; 4 and 5 only need task 1.

## 1. Contract and types

- `apps/tauri-client/src-tauri/src/contracts/obs.rs` (add to `contracts/mod.rs`), with ts-rs exports:
  - `ObsState { v, status, computerName, currentScene, scenes, transitions, currentTransition, transitionDurationMs }`
  - `ObsCommand { v, id, scene, transition?, durationMs? }`
  - `ObsAck { v, id, status: applied | rejected, reason? }`
  - Channel prefixes `obs:command`, `obs:ack`, `obs:state`.
- `packages/types/src/obs.ts`: mirrored constants, `ObsOutcome`, `ObsActionResult`, and the browser view `ObsView { clients: { clientId, state | null }[], registeredClients, lastResult }`. Copy the camera constants-drift test.
- `Docs/Specs/contracts/obs.md`: channels, payloads, timings (state every 2 s, expiry 6 s, ack 5 s), outcomes.
- `npm run types:generate`; commit `packages/types/src/generated/`.

## 2. Redis permissions

- `apps/server/src/entities/client-credentials.ts`: `CLIENT_ACL_RULES` becomes `clientAclRules(clientId)`, adding
  `(+subscribe +unsubscribe &obs:command:<id>)` and `(+publish &obs:state:<id> &obs:ack:<id>)`. Used by `apply` and `rebuild`.
- `infra/redis/start.sh`: the same for the shared development user with `*` in place of the id. Update the comment there, the drift test and `contracts/redis-streams.md`.
- Test against a real Redis: a client's user can use its own three channels and gets `NOPERM` on another's.
- `rebuild` must reject a stored client id that is not a UUID or `[A-Za-z0-9-]`, since the id now goes into an ACL rule.

## 3. Server

- `entities/obs-service.ts`, shaped like `camera-service.ts`:
  - `PSUBSCRIBE obs:state:*` and `obs:ack:*` on its own connection; client id from the channel; validate payloads; drop state after 6 s.
  - `viewFor(userId)`: only clients where `ClientRegistry.ownerOf` is that user. Add `ClientRegistry.clientsOf(userId)`.
  - `switchScene(userId, request)`: validates against the client's last state, publishes, waits for the ack, returns one outcome. No socket argument.
  - `onChange(userId)`, fired only when state differs.
- `events/obs.ts`, following `events/schedule.ts`: `obs:subscribe` (joins `obs:<userId>`, replies with the view), `obs:unsubscribe`, `obs:set`. `obs:changed` pushes the view to the room. All need a user.
- `setupObs(app)` in `obs.ts`; start and stop in `app.ts` next to the camera service.
- The view says which of the user's clients have camera presence (`app.camera.getPresences()`), so the page can tell offline from outdated.
- Tests: every outcome; another user and an admin get nothing; expiry; a bad payload is ignored.

## 4. Fake OBS and fake client

- `scripts/fake-obs.mjs`: obs-websocket 5 handshake with password, `GetVersion`, `GetSceneList`, `GetSceneTransitionList`, the set-transition, set-duration and set-program-scene requests, and their events.
- `scripts/fake-camera-client.mjs`: `--obs` publishes fake state and acks commands, so the web app runs without the real client.

## 5. Client

- `src-tauri/src/obs/`:
  - `protocol.rs`: the connection (library is the builder's choice; TLS through `native-tls`, as `reqwest` does).
  - `task.rs`: connect while enabled and signed in; backoff 1 s to 30 s; stop on a refused password until settings change.
  - `relay.rs`: the Redis side under `redis/supervisor.rs`: publish state on change and every 2 s, subscribe to commands, ack. A `NOPERM` shows "the server needs an update".
  - `secret.rs`: the password in the OS keychain.
- `state.rs`: `obs_enabled` (false), `obs_url`, `obs_owner` (the `sub` of the account that turned it on). Old configs must load.
- `commands.rs`: `set_obs_enabled`, `set_obs_url`, `set_obs_password` (write only), `obs_status`; go through `update_config`. Register in `lib.rs`.
- `account/`: expose the signed-in `sub` (from the token). If it differs from `obs_owner`, turn OBS off and delete the password.
- Webview: `pages/ObsSection.tsx` in Setup.
- Tests against an in-process fake OBS: auth success and failure, drop and reconnect, switch order, account change.
- Gate with `cargo check --lib --target x86_64-pc-windows-gnu`.

## 6. Web app

- `services/obs.service.ts` and `models/obs.model.ts`: subscribe, resubscribe on reconnect, switch, remembered client.
- `routes/stream-control/obs.tsx` at `/stream-control/obs`, linked from the Stream Control overview.
- Tests: each row of the design's message table; the highlight follows state, not the press; two clients show a picker.

## 7. Wrap up

- `AGENTS.md`: take OBS off the removed list, add the `obs.md` contract, add `scripts/fake-obs.mjs`.
- Design status to implemented, with any deviations.
- Gates: `npm run build && npm run typecheck && npm run lint`, `npm test` (with `DATABASE_TEST_URL`), `cargo test --lib -- --test-threads=1`.
- Run it end to end: fake OBS, fake client, server and web app, then a screenshot of the page.
- **By hand, by you** (not possible in a cloud session): real OBS on the same PC, on a second PC, through a `wss://` proxy, and from a remote client.
