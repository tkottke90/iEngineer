# Contract: Redis Telemetry Streams (v1)

**Status:** Current (2026-12). Supersedes `specs/002-redis-telemetry-publish/contracts/redis-streams.md`, which this document carries forward with the v1 additions marked.
**Producer:** Tauri client (`apps/tauri-client/src-tauri/src/telemetry/publisher_task.rs`).
**Consumer:** the server (`apps/server/src/entities/stream-consumer.ts`, which hands entries to `src/entities/session-router.ts`).
**Source of truth for event payloads:** the Rust structs in `src-tauri/src/contracts/events.rs`. TypeScript types are generated into `packages/types/src/generated/` (`npm run types:generate`); do not hand-edit them.

## Who may connect

Redis requires a user (`infra/redis/start.sh`; the default user is off):

- **The server** connects as `iengineer-server`, which may do everything.
- **A racing client** connects as `client-<clientId>`, with the password the server issued at registration (`desktop-identity.md`). A signed-out client does not connect at all.
- **Development tools** (the simulator, `scripts/fake-camera-client.mjs`) connect as the shared `iracing-client` user, which exists only while `REDIS_CLIENT_PASSWORD` is set.

Racing PCs outside the LAN reach Redis over TLS on a second port of the app's hostname (`Docs/Engineering/nginx-proxy-manager-redis.md`).

Both client users have the same rules (`CLIENT_ACL_RULES` in `apps/server/src/entities/client-credentials.ts`). They may `XADD` and `SET`/`SETEX` under `iracing:*`, read the live stream's pending list, `SUBSCRIBE camera:command` and `PUBLISH camera:ack`, and use their own OBS channels (`obs.md`): a `client-<id>` user only `obs:command:<id>`, `obs:state:<id>` and `obs:ack:<id>`; the shared development user any client's. A new command a client sends must be added to both.

## Streams

| Stream key                  | Rate      | MAXLEN (~) | Encoding         | Content                                               |
| --------------------------- | --------- | ---------- | ---------------- | ----------------------------------------------------- |
| `iracing:events:connection` | On change | 100        | `payload` JSON   | `ConnectionEventPayload`                              |
| `iracing:events:session`    | On change | 100        | `payload` JSON   | `SessionEventPayload`                                 |
| `iracing:telemetry:live`    | 60 Hz     | 3600       | Field per column | Every SDK variable **not** in the session set         |
| `iracing:telemetry:session` | 15 Hz     | 900        | Field per column | The session-rate variable set (`SESSION_RATE_FIELDS`) |

The live and session streams are separate inputs with separate rates. Do not merge them, and do not change which fields go where without a versioned contract change. Consumers keep the latest value from each stream and combine them in memory.

## Telemetry encoding (live and session)

Each entry is one SDK snapshot:

```
XADD iracing:telemetry:live MAXLEN ~ 3600 * _ts 1733400000123 Speed 42.37 Gear 4 CarIdxLapDistPct [0.12,0.45] ...
```

| Field              | Encoding                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_ts`              | Publisher wall clock, Unix ms, decimal string                                                                                                                                                                                                                                                            |
| `_client`          | The publishing client's id (`AppConfig.client_id`, a UUID). Absent from a client that predates it; the server then treats the entries as one legacy client. A decoder must read it as a string even if it looks numeric.                                                                                 |
| `_client_version`  | The publishing client's version (`MAJOR.MINOR.PATCH`, the app's release version). The server refuses entries whose major differs from its own, and an entry with none counts as major 0 (`Docs/Specs/release-deployment.md` §2). It then drops that client's events too. A decoder reads it as a string. |
| `<SdkName>`        | The iRacing variable name **exactly as the SDK names it** (PascalCase, e.g. `FuelLevel`, `CarIdxLapCompleted`, `LapDeltaToBestLap`)                                                                                                                                                                      |
| Numbers            | Decimal string (`"42.37"`, `"-1"`)                                                                                                                                                                                                                                                                       |
| Booleans           | `"true"` / `"false"`                                                                                                                                                                                                                                                                                     |
| Arrays (`CarIdx*`) | JSON array string (`"[0.12,0.45]"`). Boolean arrays (`CarIdxOnPitRoad`) are `0`/`1` elements (`"[0,1,0]"`), never `"true"`/`"false"`.                                                                                                                                                                    |
| Unavailable value  | Empty string `""`. Consumers MUST treat it as missing, not as 0.                                                                                                                                                                                                                                         |

Consumers must decode by SDK name. The server converts to its own camelCase domain types in one place (`apps/server/src/utils/telemetry-decode.utils.ts`). The test injectors in `scripts/` write this same encoding.

### Field placement relevant to analysis

| Need                      | Variables                                                                                                                     | Stream  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------- |
| Fuel                      | `FuelLevel`, `FuelLevelPct`, `FuelUsePerHour`                                                                                 | session |
| Lap times                 | `LapLastLapTime`, `LapBestLapTime`, `LapCurrentLapTime`, `LapDeltaToBestLap`                                                  | session |
| Session remaining         | `SessionLapsRemain`, `SessionTimeRemain`                                                                                      | session |
| Field timing              | `CarIdxLapCompleted`, `CarIdxPosition`, `CarIdxLastLapTime`, `CarIdxBestLapTime`, `CarIdxF2Time`, `CarIdxOnPitRoad`           | session |
| Pit service               | `PitSvFlags`, `PitRepairLeft`, `PitOptRepairLeft`                                                                             | session |
| Lap boundary              | `LapCompleted`, `Lap`, `LapDistPct`                                                                                           | live    |
| Pit state                 | `OnPitRoad`, `PlayerCarInPitStall`, `PitstopActive`, `PitSvFuel`                                                              | live    |
| Session state             | `SessionNum`, `SessionState`, `SessionFlags`, `SessionTime`                                                                   | live    |
| Camera selection          | `CamCarIdx`, `CamGroupNumber`, `CamCameraNumber`                                                                              | live    |
| Car                       | `Speed`, `Gear`, `RPM`, `Throttle`, `Brake`                                                                                   | live    |
| Player in the car         | `IsOnTrack` (true in the pit stall too; its value after the player leaves the car is unverified)                              | live    |
| Player and team incidents | `PlayerCarMyIncidentCount`, `PlayerCarTeamIncidentCount`, `PlayerCarDriverIncidentCount` (only the player's car reports them) | live    |

Lap boundaries come from the 60 Hz `LapCompleted`. The fuel at a boundary is the latest 15 Hz `FuelLevel`, which is at most ~67 ms old. Measure this against real sessions before promoting any fuel field to the live stream (see `Docs/plans/reset-baseline.md`).

## Event payloads

### `iracing:events:connection` → `ConnectionEventPayload`

```json
{ "status": "Connected" | "Disconnected", "ts": 1733400000123 }
```

### `iracing:events:session` → `SessionEventPayload`

It is emitted whenever iRacing's session-info update counter changes, which can happen many times per session. It is also emitted with `active: false` on iRacing disconnect, and as a snapshot whenever the publisher (re)connects to Redis.

```json
{
  "active": true,
  "ts": 1733400000123,
  "track_name": "sebring international",
  "track_display_name": "Sebring International Raceway",
  "track_config_name": "International",
  "player_car_name": "Porsche 911 GT3 R",
  "player_car_idx": 1,
  "session_type": "Race",
  "session_num": 2,
  "wall_clock_time": "14:32:07",
  "session_id": 123456,
  "sub_session_id": 7890123,
  "fuel_max_ltr": 104.0,
  "max_fuel_pct": 1.0,
  "player_user_id": 841653,
  "drivers": [
    {
      "car_idx": 1,
      "user_name": "Jane Driver",
      "car_number": "007",
      "team_name": "Jane Driver",
      "car_class_id": 4029,
      "car_class_short_name": "GT3",
      "car_screen_name": "Porsche 911 GT3 R",
      "is_spectator": false,
      "is_pace_car": false,
      "abbrev_name": "Driver, J",
      "irating": 2350,
      "license_string": "A 3.41",
      "license_sub_level": 341,
      "user_id": 841653
    }
  ],
  "camera_groups": [{ "group_num": 9, "group_name": "TV1" }],
  "tire_compounds": [
    { "index": 0, "name": "Hard" },
    { "index": 1, "name": "Wet" }
  ]
}
```

- **v0 fields:** `active`, `ts`, `track_name`, `player_car_name`, `player_car_idx`, `session_type`, `wall_clock_time`.
- **v1 additions (additive):** `session_id`, `sub_session_id`, `fuel_max_ltr`, `max_fuel_pct`, `drivers`, `camera_groups`. Consumers must tolerate their absence, since an older client may send v0 only.
- **v1.4 addition (additive):** `session_num`, the `SessionNum` that `session_type` describes. The client sends a new event when `SessionNum` changes. The server writes a session's type only from an event whose `session_num` matches its key; without the field (an older client) it takes the latest event's type, which can be the previous session's.
- **v1.1 additions (additive, 2026-12):**
  - `track_display_name` and `track_config_name` on the event;
  - `abbrev_name`, `irating`, `license_string` and `license_sub_level` on each driver.

  All come from the session YAML and are omitted when iRacing doesn't report them (e.g. pace car, AI). `license_sub_level` is the safety rating × 100 (`341` = 3.41). `license_string` is display-ready.

- **v1.2 additions (additive, 2026-12):**
  - `user_id` on each driver: the iRacing customer id (`UserID`), positive only. The pace car's -1 and a missing or 0 id are omitted.
  - `player_user_id` on the event: `DriverInfo.DriverUserID`, the player's customer id. Omitted when not reported.

  **One entry per car.** In a team event the YAML lists a single `Drivers` entry per `car_idx`, naming the current driver. It lags a driver swap: when a team-mate hands over, the entry still names the previous driver for some time (by the player's recollection under about a minute; not yet measured). The player's own identity in their car is therefore `player_user_id`, not the entry for `player_car_idx`. `CurDriverIncidentCount` and `TeamIncidentCount` in the YAML are -1 for every car but the player's, so the contract does not carry them.

- **v1.3 addition (additive):** `client_id` on both event payloads, the publishing client's id. Every event of a client carries it, including the inactive one.
- **v1.4 addition (additive, 2026-12):** `tire_compounds` on the event: `DriverInfo.DriverTires`, one `{ index, name }` per compound (`TireIndex`, `TireCompoundType`). `CarIdxTireCompound` on the session stream holds the index. An entry without an index or a name is left out. Consumers must tolerate its absence (an older client); without it a compound has no name, which the server reports as `null`.
- When `active` is false, the payload is exactly `{ "active": false, "ts": …, "client_id": … }`.
- **Additive (2026-12):** `CarIdxSessionFlags` on the session stream, `irsdk_Flags` bits per car. The server raises `hero:blue_flag` from an analysed car's `blue` bit. Consumers must tolerate its absence (an older client).
- `player_car_name` is the player's car (`DriverCarIdx`), not `Drivers[0]`.
- `session_type` is the type of the session that is running (`Practice`, `Open Qualify`, `Race`, ...), taken from `SessionInfo.Sessions[]` for the live `SessionNum`. It falls back to the event type (`WeekendInfo.EventType`), then `unknown`. Clients before 2026-12 sent the event type only, so a practice or qualifying session in a race weekend read "Race".
- `car_number` is a string. Leading zeros are significant to iRacing (`"007"` is not `"7"`).
- Camera group numbers are only valid for the current session. Never hard-code them.
- `fuel_max_ltr × max_fuel_pct` is the usable tank capacity.

## Session identity

The server derives a stable **session key** (`apps/server/src/entities/session-tracker.ts`) and uses it for all per-session state, Redis keys and database rows:

```
sessionKey = "<base>:<SessionNum>"
base       = sub_session_id  if > 0
           | "s" + session_id  if > 0
           | "local-" + client_id + "-" + ts of the client's first active session event after a connect or inactive event
SessionNum = latest live `SessionNum` (0 until the first live frame)
```

- Repeated session events with the same base do not create a new session.
- An offline base carries the client's id, so two clients' offline sessions never share a key. Keys recorded before 2026-12-17 (`local-<ts>`) keep their old form.
- A change of base, a change of `SessionNum` (practice → qualify → race), `active: false`, or an iRacing disconnect ends the current session. Per-session analysis state is then reset.
- **Freshness:** for any value, `ageMs = now − receivedAt`, the time the server read the frame it came from (`_ts` is the publisher's clock and is not used for ages). The server publishes ages, not just values, so the UI can show stale data.

### Publish scopes

Each variable has one scope, set by the client (`scope_of` in `publisher_task.rs`). The stream a variable lands on (live or session) is unchanged; scope decides whether this client sends it.

| Scope  | Variables                                                                                                                                                                                                                                                     | Sent when                                                                                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Client | `IsOnTrack`, `PlayerCarIdx`, `SessionTime`, `SessionNum`, `SessionTick`, `PlayerCarMyIncidentCount`, `PlayerCarTeamIncidentCount`, `PlayerCarTowTime`, `Cam*`                                                                                                 | Always. The incident counters are provisional: they move to Car if they freeze out of the car. `PlayerCarTowTime` is here because a tow can close the in-car gate. |
| Field  | `CarIdx*`, `SessionFlags`, `SessionState`, `SessionTimeRemain`, `SessionLapsRemain`, `SessionTimeTotal`, `SessionLapsTotal`, `SessionUniqueID`, weather and track temperature variables (`Precipitation`, `TrackWetness` and `WeatherDeclaredWet` among them) | The client holds the field lease. Until the lease exists every client sends them.                                                                                  |
| Car    | Every other variable (fuel, tires, lap timing, `LapCompleted`, `OnPitRoad`, speed, inputs, pit service, ...)                                                                                                                                                  | The in-car gate is open.                                                                                                                                           |

A variable not listed is Car scope, so a new SDK variable is never sent by every client.

The in-car gate reads `IsOnTrack` and is provisional. It fails open: a missing or unreadable `IsOnTrack` sends everything. It closes only after `IsOnTrack` has been false for 1 s, and opens at once when it is true. A gated entry simply lacks the Car fields; a consumer reads them as absent (`null`), never 0.

## Several clients and several sessions

More than one client can publish into the same streams. Entries are told apart by `_client` (telemetry) and `client_id` (events).

The server analyses **every live session at once**, each in its own context (Docs/Specs/concurrent-sessions.md):

- **One context per session base.** A client's active session event puts it in the context for its base, opening one if needed. Its later entries go there. A client with no context yet (no session event, or over the cap) is recorded and nothing else.
- **The field client.** The first client of a session to send is its field client: only its entries drive the field (positions, gaps, flags, every car's laps and stints), the session's identity and its `SessionNum`. Other clients' field arrays are ignored. A field client silent for 5 s, or leaving, gives way to the next client of the session that sends, whose latest session event then becomes the session's; field state is not reset.
- **Every client feeds its own car** (Docs/Specs/per-car-analysis.md). Each car with a client has its own analysis (laps, fuel, tyres, pit window, incidents), fed by one client at a time:
  - A client's driver **claims** its car when the client's in-car gate opens (a live frame with `IsOnTrack` not false, at most 2 s old). The newest claim holds the car; the field client's `Drivers` entry, once it changes after a claim, settles between two candidates but never takes a car from a lone one.
  - The client whose driver holds the car feeds it. With no driver of a client in the car, the car's last feeder (or any of its clients) keeps feeding it the lean stream, so the fuel estimate goes on.
  - The analysis stays with the car across a driver swap: its laps, fuel per lap and tyre model carry over.
  - A client's incident counters are its own driver's; the team counter's share above them counts as a team-mate's only while the car has no other client.
- **A session ends** when its last client sends an inactive or disconnect event or moves to another base, when the field client's `SessionNum` changes (the next key opens in the same context), or after `pipeline.idleSessionMs` (default 120 s) with no entry from any of its clients. Any other client leaving just leaves.
- **The cap.** `pipeline.maxLiveSessions` (default 100) sessions are analysed at once. A session beyond it is recorded only, with one warning, and opens on its client's next session event once a slot is free.
- **Recovery.** Each live session's identity is checkpointed in `<prefix>:session-identities` (base → `{ sessionNum, key, clientId, savedAt }`). A restarted server restores every one, up to the cap, before reading the streams.
- After a restart, the server seeds from the newest event of each client, not only the newest event overall.

## Publisher guarantees

These are unchanged from v0.

1. Best-effort delivery. Entries can be lost on Redis backpressure or reconnect, so consumers must tolerate gaps.
2. Entry IDs increase monotonically within a stream.
3. No replay. On reconnect, the publisher re-sends connection and session snapshots, then resumes telemetry.
4. Telemetry is suppressed while there is no active session (main menu or lobby).

## Consumer groups

Group names are `<redis.keyPrefix>:<processor>`. The prefix is `hub` by default and in `infra/config/config.yaml`; a second server sharing a Redis needs its own.

| Group                            | Stream                      |
| -------------------------------- | --------------------------- |
| `hub:live-processor`             | `iracing:telemetry:live`    |
| `hub:session-processor`          | `iracing:telemetry:session` |
| `hub:session-event-processor`    | `iracing:events:session`    |
| `hub:connection-event-processor` | `iracing:events:connection` |

Pre-reset groups `hub:racing-engineer` and `hub:stream-engineer` are destroyed on server startup.
