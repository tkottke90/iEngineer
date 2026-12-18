# Reset Baseline (Phase 0)

Recorded on 2026-12-05 on branch `chore/reset` at `cb3dcfa`, before any reset changes. Machine: macOS (arm64), Node 24.11, cargo 1.96.

## Gate results

| Check               | Command                                                                             | Result                                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install             | `npm ci`                                                                            | ✅ 875 packages, postinstall patch applied                                                                                                                     |
| Root build          | `npm run build`                                                                     | ❌ fails in `pocs/0002-local-stt-latency` (whisper `cargo build --features metal`); POC workspaces are part of the root build                                  |
| Package build       | `npm run build -w packages/types -w packages/ui`                                    | ✅                                                                                                                                                             |
| App build           | `npm run build -w apps/hub-server -w apps/tauri-client`                             | ✅                                                                                                                                                             |
| Typecheck           | `npm run typecheck`                                                                 | ✅ but `apps/hub-server` has no `typecheck` script, so the hub is not typechecked                                                                              |
| Lint                | `npm run lint`                                                                      | ❌ 27 errors / 17 warnings before the reset (hub models/pipeline/tests, `packages/ui` AudioDeviceTestPanel, and `.agents/skills/**` which is not product code) |
| JS tests            | `npm test -w packages/types -w packages/ui -w apps/tauri-client -w apps/hub-server` | ✅ types 12, ui 5, tauri-client 14, hub 152 passing                                                                                                            |
| Rust tests          | `cargo test -p iracing-engineer --lib -- --test-threads=1` (needs Redis on :6379)   | ✅ 70 passed                                                                                                                                                   |
| Windows cross-check | `cargo check --lib --target x86_64-pc-windows-gnu`                                  | ✅ (mingw toolchain installed)                                                                                                                                 |

CI (`.github/workflows/ci.yml`) runs only build and test, not lint or typecheck, which is why the lint failures went unnoticed.

## Telemetry payload findings

From `apps/tauri-client/src-tauri/src/telemetry/publisher_task.rs` and `iracing/watcher.rs`:

- **`iracing:telemetry:session` (15 Hz)** carries only the fields in `SESSION_RATE_FIELDS`: fuel, temps, tire temps/wear, lap timing, session remaining, positions, `CarIdx*` timing and pit status, and `PitSvFlags`/`PitOptRepairLeft`/`PitRepairLeft`.
- **`iracing:telemetry:live` (60 Hz)** carries every other SDK variable. That includes `LapCompleted`, `Lap`, `OnPitRoad`, `PlayerCarInPitStall`, `PitSvFuel`, `SessionNum`, `SessionState`, `SessionFlags`, `CamCarIdx`, `CamGroupNumber` and `CamCameraNumber`. The camera selection and pit/session state are therefore already available to the hub with no publisher change.
- Both streams use field-per-column encoding with `_ts` (unix ms), plus JSON arrays for `CarIdx*`. No single Rust struct describes them, so their TypeScript shape stays hand-written and gets a contract test.
- **`iracing:events:session`** (`SessionEventPayload`) carries only `active`, `ts`, `track_name`, `player_car_name`, `player_car_idx`, `session_type` and `wall_clock_time`. It is **missing** the following, all of which the reset needs and all of which are in the session YAML that `watcher.rs` already reads:
  - `WeekendInfo.SessionID` / `SubSessionID`, for a stable session key;
  - the `DriverInfo.Drivers` list (car index, number, name, class), which the hub needs for `seedFieldState()` and the camera car picker;
  - `CameraInfo.Groups`, for the camera buttons;
  - `DriverInfo.DriverCarFuelMaxLtr`, to cap the pit fuel recommendation.
- Bug: `player_car_name` is read from `Drivers[0]`, not from the player's driver entry (`DriverCarIdx`).

These fields are added to the session event as an additive v1 change (Slice 4). The stream payloads and rates stay unchanged.

## Phase 0 measurement (provisional)

I could not capture real telemetry from this environment. Persistence cadence (1 Hz), retention (30 days for samples) and fuel tolerances are provisional defaults, configurable through env vars. Re-tune them after recording one real session (see the Windows checklist in the reset implementation plan).
