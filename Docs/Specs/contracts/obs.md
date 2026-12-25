# Contract: OBS control over Redis Pub/Sub (v1)

**Status:** Current (2026-12).
**Producer of commands / consumer of state and acks:** the server (`apps/server/src/entities/obs-service.ts`), on behalf of the web app's `obs:set` socket event.
**Consumer of commands / producer of state and acks:** the Tauri client (`apps/tauri-client/src-tauri/src/obs/`), which holds the connection to the user's OBS.
**Source of truth:** `apps/tauri-client/src-tauri/src/contracts/obs.rs`. Types are generated into `packages/types/src/generated/`; constants are mirrored in `packages/types/src/obs.ts`, and a Rust test fails if they drift.
**Design:** `Docs/Specs/obs-connection.md`.

## Channels

Every channel is per client. A client's Redis user may subscribe and publish only on its own (`redis-streams.md`, Who may connect). The server takes the client id from the channel name, never from a payload.

| Channel                  | Direction       | Payload                                   |
| ------------------------ | --------------- | ----------------------------------------- |
| `obs:state:<clientId>`   | client → server | `ObsState`, on every change and every 2 s |
| `obs:command:<clientId>` | server → client | `ObsCommand`                              |
| `obs:ack:<clientId>`     | client → server | `ObsAck`, one per command                 |

Neither the OBS password nor its address is ever sent.

## `ObsState`

```json
{
  "v": 1,
  "status": "connected",
  "computerName": "STREAM-PC",
  "currentScene": "Race Cam",
  "scenes": ["Race Cam", "Pit Lane"],
  "transitions": ["Cut", "Fade"],
  "currentTransition": "Fade",
  "transitionDurationMs": 300
}
```

`status` is `disabled`, `connecting`, `unreachable`, `auth_failed`, `incompatible` or `connected`. Unless it is `connected` the lists are empty and the nullable fields are null. `scenes` is in the order OBS shows them. `transitionDurationMs` is null for a transition with a fixed duration.

The server keeps the newest state in memory and drops it after 6 s of silence.

## `ObsCommand`

| Field        | Rule                                        |
| ------------ | ------------------------------------------- |
| `v`          | `1`                                         |
| `id`         | 1–64 characters, unique per command         |
| `scene`      | 1–1024 bytes, the scene to put on air       |
| `transition` | optional; selected in OBS before the switch |
| `durationMs` | optional, 50–20000; set before the switch   |

The client selects the transition, sets the duration, then sets the program scene, and stops at the first refusal. A scene with its own transition override in OBS uses the override.

## `ObsAck`

`{ "v": 1, "id": "…", "status": "applied" }`, or `"status": "rejected"` with a `reason`: OBS's own message, or the client's `ObsStatus` when it is not connected. `applied` means OBS accepted the switch. A command too malformed to read is acked with `id: ""`, which the server ignores.

## Server outcomes

| Outcome           | When                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `invalid`         | The client is not the caller's, or the scene, transition or duration fails validation       |
| `not_connected`   | No current state from the client                                                            |
| `disabled`        | OBS control is off on the client                                                            |
| `obs_unavailable` | The client is not connected to OBS                                                          |
| `not_delivered`   | `PUBLISH` reached no subscriber, or failed                                                  |
| `timeout`         | No ack within 5 s. Whether OBS switched is unknown; the next state shows what is on air     |
| `applied`         | From the ack                                                                                |
| `rejected`        | From the ack, with its `reason` (`disabled` and the OBS statuses map to the outcomes above) |

Nothing is queued or retried.

## Who may see and command a client

Only the user the client is registered to. Admins and team-mates get nothing.

## Browser events

All need a signed-in user; each user gets only their own clients.

| Event             | Direction        | Details                                                                                             |
| ----------------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| `obs:subscribe`   | browser → server | none; the reply is an `ObsView`                                                                     |
| `obs:changed`     | server → browser | an `ObsView`, when the user's state, clients or last result change                                  |
| `obs:unsubscribe` | browser → server | none                                                                                                |
| `obs:set`         | browser → server | `ObsSwitchRequest { clientId, scene, transition?, durationMs? }`; the reply is an `ObsActionResult` |

`ObsView` is `{ clients: [{ clientId, online, state, setup }], lastResult }`, listing every client registered to the user. `online` is true with camera presence or OBS state; `state` is null for a client that reports none.

`setup` is null unless OBS control is on for that client: `{ computerName, scenes, transitions }`, the lists as last seen from a connected client. The server saves it in the hash `<keyPrefix>:obs-setups` (with the owner's user id, so another account never sees it), so it outlives the client's state and a server restart. A state of `disabled` removes it.
