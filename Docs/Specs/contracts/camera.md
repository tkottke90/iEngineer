# Contract: Camera Control over Redis Pub/Sub (v1)

**Status:** Current (reset, 2026-12).
**Producer of commands:** the hub, on behalf of the browser dashboard.
**Consumer of commands / producer of acks:** the Tauri client.
**Source of truth:** `apps/tauri-client/src-tauri/src/contracts/camera.rs`. The TypeScript types are generated into `packages/types/src/generated/`. The constants are mirrored in `packages/types/src/camera.ts`, and a Rust test fails if the two copies drift apart.

## Scope and the single-client assumption

v1 supports **one active racing client**. Every subscriber to `camera:command` acts on every command, and nothing routes a command to one client. Running two Tauri clients against the same Redis is unsupported in v1. A future v2 would add `targetClientId` to the command and to presence.

Redis Pub/Sub does not queue messages. A command published while no client is subscribed is lost. The hub therefore reports the outcome of every command explicitly (see Hub outcomes). It never assumes success.

## Keys and channels

| Name | Kind | Written by | Purpose |
| --- | --- | --- | --- |
| `camera:command` | Pub/Sub channel | Hub | Camera switch requests |
| `camera:ack` | Pub/Sub channel | Tauri | One ack per received command |
| `iracing:client:presence` | String key, JSON, `EX 6` | Tauri | Heartbeat refreshed every 2 s |

## `camera:command` → `CameraCommand`

```json
{
  "v": 1,
  "id": "6f1d9c1e-2f7a-4f43-9a8e-2b8f3f4b8c11",
  "issuedAt": 1733400000123,
  "action": "switch_num",
  "carNumber": "007",
  "group": 9,
  "camera": 0
}
```

| Field | Rule |
| --- | --- |
| `v` | Must be `1` |
| `id` | 1–64 characters, unique per command (UUID) |
| `issuedAt` | Hub wall clock in Unix ms. Informational only, because the hub and racing PC clocks may differ. Not used to reject commands. |
| `action` | `"switch_num"`, which is iRacing `CamSwitchNum` (follow a car by its displayed number) |
| `carNumber` | 1–3 ASCII digits. Leading zeros are significant. Must belong to a driver in the current session. |
| `group` | 1–65535. Must be a `CameraInfo` group in the current session. |
| `camera` | 0–65535. `0` lets iRacing choose the active camera in the group. |

**Validation happens twice.** The hub validates shape and ranges before publishing. The Tauri client validates again, together with the session-dependent checks below, before it sends anything to iRacing.

## `camera:ack` → `CameraAck`

```json
{ "v": 1, "id": "6f1d…", "status": "applied", "clientId": "c0ffee…", "ts": 1733400000150 }
```

| `status` | Meaning |
| --- | --- |
| `applied` | The broadcast message was sent to iRacing. iRacing gives no confirmation, so the dashboard confirms the switch from the live `CamCarIdx` / `CamGroupNumber` values. |
| `rejected` | Validation failed: bad shape or range, unknown car or group, no active session, or iRacing not connected. `reason` says which. |
| `unsupported` | This client cannot switch cameras. Only Windows builds can. |
| `error` | Sending the broadcast message failed. `reason` carries the OS error. |

For a command too malformed to read, the ack has `id: ""` and the hub ignores it.

## `iracing:client:presence` → `ClientPresence`

```json
{ "v": 1, "clientId": "c0ffee…", "platform": "windows", "cameraSupported": true, "iracingConnected": true, "ts": 1733400000000 }
```

- The client writes this key with `SET … EX 6` every 2 s, while its Redis connection is up.
- If the key is missing, no client is connected.
- `clientId` is a UUID that is generated once and stored in the client's `config.json`.

## Hub outcomes

The browser action that requests a switch resolves to exactly one of these:

| Outcome | When |
| --- | --- |
| `invalid` | The hub-side validation failed. Nothing was published. |
| `not_connected` | There is no presence key. Nothing was published. |
| `unsupported` | Presence reports `cameraSupported: false`. Nothing was published. |
| `not_delivered` | `PUBLISH` returned 0 subscribers. |
| `timeout` | No ack with this `id` arrived within 2 s. |
| `applied` / `rejected` / `error` | Taken from the ack (`reason` passed through) |

## Platform

Camera switching uses iRacing's Windows broadcast message, `RegisterWindowMessage("IRSDK_BROADCASTMSG")` sent with `SendNotifyMessage(HWND_BROADCAST, …)`. The parameters are packed as `wParam = MAKELONG(CamSwitchNum, carNumberPadded)` and `lParam = MAKELONG(group, camera)`. Car numbers are padded the iRacing way: leading zeros are encoded in the thousands digits. On every other platform the client acks `unsupported`, and its presence reports `cameraSupported: false`.
