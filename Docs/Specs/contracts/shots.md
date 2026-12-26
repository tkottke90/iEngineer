# Contract: Shots

**Status:** Current. Design: [`../obs-shots.md`](../obs-shots.md). Types: `packages/types/src/shots.ts`.

A shot is an OBS scene and an iRacing camera taken together. It adds no Redis channel: the server sends it as an `obs:command` ([obs.md](./obs.md)) and a `camera:command` ([camera.md](./camera.md)) at the same moment.

## Content

`ShotContent` is `{ obs: { scene, transition?, durationMs? } | null, camera: { groupName, car } | null }`, with `car` either `{ role: 'us' | 'ahead' | 'behind' | 'leader' }` or `{ number }`. At least one side is set. The group is a name, resolved against the session's `camera_groups` when taken. Roles are resolved against the car the socket views.

## Browser events

All need a signed-in user, and act on that user's own shots, computers and history.

| Event               | `details` sent                             | Reply        |
| ------------------- | ------------------------------------------ | ------------ |
| `shots:subscribe`   | none                                       | `ShotsView`  |
| `shots:unsubscribe` | none                                       | none         |
| `shots:take`        | `{ content }`                              | `TakeResult` |
| `shots:back`        | none                                       | `TakeResult` |
| `shots:save`        | `{ id?, name, content }`; `id` replaces it | `ShotReply`  |
| `shots:delete`      | `{ id }`                                   | `ShotReply`  |
| `shots:computers`   | `{ obs, camera }`: client ids or null      | `ShotReply`  |

`shots:changed` pushes a `ShotsView` when it changes. A request that cannot be read gets `system:error:invalid-message`.

## Rules

- **Limits:** 50 saved shots per user; names of 1 to 40 characters, unique per user.
- **Computers:** the saved choice, else the only candidate. The OBS computer is one of the user's own clients. The camera computer can be chosen and commanded only while it is in the car the socket views.
- **Taking:** each side succeeds or fails alone, with a reason. A side left null is null in `TakeResult`.
- **History:** 20 entries per user, in memory. An entry is a scene and the last camera chosen in iEngineer. Takes, `camera:set` on the chosen camera computer, and a scene changed in OBS that holds for 2 s add one. Camera changes made in iRacing add nothing. Changing a computer clears it.
- **Back:** takes the previous entry, leaving the camera alone if it has none.
- `since` is when the newest entry was added.

## Triggers

`ShotsView.linedUp` is `{ ruleName, content, at }` while a trigger (`triggers.md`) has a shot waiting for the user. A take by the user, a newer one or the master switch going off clears it. The server sends the camera before the scene when a scene delay is set.
