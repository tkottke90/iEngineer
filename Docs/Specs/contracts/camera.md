# Contract: Camera Control over Redis Pub/Sub (v1)

**Status:** Current (2026-12).
**Producer of commands / consumer of acks:** the server (`apps/server/src/entities/camera-service.ts`), on behalf of the web app's `camera:set` socket event (`browser-feed.md`, Camera).
**Consumer of commands / producer of acks:** the Tauri client (`apps/tauri-client/src-tauri/src/camera/`).
**Source of truth:** `apps/tauri-client/src-tauri/src/contracts/camera.rs`. The TypeScript types are generated into `packages/types/src/generated/`. The constants are mirrored in `packages/types/src/camera.ts`, and a Rust test fails if the two copies drift apart.

## Several clients, and opt-in control

Several racing clients can be connected to one server. Every subscriber to `camera:command` receives every command, but a command names its target in `targetClientId`, and **only that client acts on and acks it**. A client ignores a command addressed to another client and sends no ack for it.

**Camera control is opt-in on each client.** It is off until the user turns it on (`camera_control_enabled` in the client's `config.json`, a checkbox in Settings). The client enforces this itself when a command arrives, so the server's own check is a courtesy, not a guard. A racing client's Redis user may only subscribe to `camera:command` and publish `camera:ack` (`redis-streams.md`, Who may connect), so another client cannot send commands; anything with the server's Redis user still can. A second setting, **refuse while driving** (on by default), makes a client refuse commands while its driver is in the car (`IsOnTrack`), so a dashboard operator cannot move a driver's view mid-stint.

An existing client that is upgraded starts with camera control off.

Redis Pub/Sub does not queue messages. A command published while no client is subscribed is lost. The server therefore reports the outcome of every command explicitly (see Server outcomes). It never assumes success.

## Keys and channels

| Name                                 | Kind                     | Written by | Purpose                                           |
| ------------------------------------ | ------------------------ | ---------- | ------------------------------------------------- |
| `camera:command`                     | Pub/Sub channel          | Server     | Camera switch requests                            |
| `camera:ack`                         | Pub/Sub channel          | Tauri      | One ack per received command                      |
| `iracing:client:presence:<clientId>` | String key, JSON, `EX 6` | Tauri      | Heartbeat refreshed every 2 s, one key per client |

## `camera:command` → `CameraCommand`

```json
{
  "v": 1,
  "id": "6f1d9c1e-2f7a-4f43-9a8e-2b8f3f4b8c11",
  "targetClientId": "c0ffee…",
  "issuedAt": 1733400000123,
  "action": "switch_num",
  "carNumber": "007",
  "group": 9,
  "camera": 0
}
```

| Field            | Rule                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `v`              | Must be `1`                                                                                                                                            |
| `id`             | 1–64 characters, unique per command (UUID)                                                                                                             |
| `targetClientId` | 1–64 characters. The one client that acts on the command: a `ClientPresence.clientId`. A command without it is rejected by every client that reads it. |
| `issuedAt`       | Server wall clock in Unix ms. Informational only, because the server and racing PC clocks may differ. Not used to reject commands.                     |
| `action`         | `"switch_num"`, which is iRacing `CamSwitchNum` (follow a car by its displayed number), or `"show_ui"` / `"hide_ui"` (below)                           |
| `carNumber`      | 1–3 ASCII digits. Leading zeros are significant. Must belong to a driver in the current session.                                                       |
| `group`          | 1–65535. Must be a `CameraInfo` group in the current session.                                                                                          |
| `camera`         | 0–65535. `0` lets iRacing choose the active camera in the group.                                                                                       |

**Validation happens twice.** The server validates shape and ranges, and the car and group against the caller's session, before publishing. The Tauri client validates again, together with the session-dependent checks below, before it sends anything to iRacing.

### `show_ui` and `hide_ui`

These show or hide iRacing's on-screen interface. They carry no `carNumber`, `group` or `camera`. The client sends `CamSetState` with its current `CamCameraState`, changing only the `UIHidden` bit. The opt-in and refuse-while-driving rules apply; an active session is not needed, only iRacing running.

### `follow`

`{ action: "follow", follow: "exciting" | "incident", group, camera? }`, with no `carNumber`. iRacing picks the car: the client sends `CamSwitchPos` with `irsdk_csFocusAtExiting` (-1) or `irsdk_csFocusAtIncident` (-3) as the position. Presence reports `followSupported`; the server sends `follow` to no client without it.

## `camera:ack` → `CameraAck`

```json
{ "v": 1, "id": "6f1d…", "status": "applied", "clientId": "c0ffee…", "ts": 1733400000150 }
```

| `status`      | Meaning                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `applied`     | The broadcast message was sent to iRacing. iRacing gives no confirmation, so the dashboard confirms the switch from the live `CamCarIdx` / `CamGroupNumber` values.                                                                                                |
| `rejected`    | The client refused. `reason` says why: bad shape or range, unknown car or group, no active session, iRacing not connected, **`disabled`** (the user has not turned camera control on) or **`driving`** (the driver is in the car and the client is set to refuse). |
| `unsupported` | This client cannot switch cameras. Only Windows builds can.                                                                                                                                                                                                        |
| `error`       | Sending the broadcast message failed. `reason` carries the OS error.                                                                                                                                                                                               |

For a command too malformed to read, the ack has `id: ""` and the server ignores it.

## `iracing:client:presence:<clientId>` → `ClientPresence`

```json
{
  "v": 1,
  "clientId": "c0ffee…",
  "platform": "windows",
  "cameraSupported": true,
  "cameraEnabled": true,
  "inCar": false,
  "iracingConnected": true,
  "uiVisible": true,
  "followSupported": true,
  "ts": 1733400000000
}
```

- The client writes its own key with `SET … EX 6` every 2 s, while its Redis connection is up. The server lists clients with `SCAN iracing:client:presence:*` every second; a key that is missing or expired means that client is gone.
- `cameraEnabled` is the user's opt-in. `inCar` is true while the driver is in the car (`IsOnTrack`). The server reports `inCar` but does not decide on it: the client applies its own refuse-while-driving setting.
- `uiVisible` is whether iRacing's interface is showing (`UIHidden` clear). Absent while iRacing is not connected, and from a client too old to report it; the server sends such a client no `show_ui` or `hide_ui`.
- `clientId` is a UUID that is generated once and stored in the client's `config.json`.

## Server outcomes

The `camera:set` request names a target client (optional while exactly one client in the caller's car is connected) and resolves to exactly one of these, always about that target:

| Outcome                          | When                                                                                                                                                                                                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid`                        | The server-side validation failed, the target is not a client in the caller's car (`Not a client in your car`), or the caller has no view of the live session (`No live session for you`). Nothing was published. |
| `not_connected`                  | The target has no presence key, no client in the caller's car is connected, or Redis is unavailable. Nothing was published.                                                                                       |
| `unsupported`                    | Presence reports `cameraSupported: false`. Nothing was published.                                                                                                                                                 |
| `disabled`                       | Presence reports `cameraEnabled: false`, or the client acked `rejected` with reason `disabled`.                                                                                                                   |
| `driving`                        | The client acked `rejected` with reason `driving`.                                                                                                                                                                |
| `not_delivered`                  | `PUBLISH` returned 0 subscribers, or failed.                                                                                                                                                                      |
| `timeout`                        | No ack with this `id` from the target arrived within 2 s. An ack for the same `id` from any other client is ignored.                                                                                              |
| `applied` / `rejected` / `error` | Taken from the ack (`reason` passed through)                                                                                                                                                                      |

With several clients in the caller's car connected and no target given, the request is `invalid`.

## Who may command a client

Design: `Docs/Specs/live-views.md` §3.

A browser socket sees and commands only the **clients in the car it views**: clients whose player car it is and that are in the live session (the accepted client, or one sharing its real base). A member views their own car, so they reach their own client and their team-mates' clients in that car. An admin reaches any car's clients through the car picker. A client with no known car, in the menus or in another session, is in no car.

- The dashboard's camera panel and `connection.clients` list only the viewed car's clients.
- The last command is kept per client; a panel shows the newest among its car's clients, so one car's commands never show on another's panel.
- The client's own opt-in and refuse-while-driving setting stay the final guard.

## Platform

Camera switching uses iRacing's Windows broadcast message, `RegisterWindowMessage("IRSDK_BROADCASTMSG")` sent with `SendNotifyMessage(HWND_BROADCAST, …)`. The parameters are packed as `wParam = MAKELONG(CamSwitchNum, carNumberPadded)` and `lParam = MAKELONG(group, camera)`. Car numbers are padded the iRacing way: leading zeros are encoded in the thousands digits. On every other platform the client acks `unsupported`, and its presence reports `cameraSupported: false`.
