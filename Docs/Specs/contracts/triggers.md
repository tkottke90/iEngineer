# Contract: Broadcast triggers (v1)

**Status:** Current (2026-12).
**Producer:** the server (`apps/server/src/entities/trigger-service.ts`). **Consumer:** the web app.
**Types:** `packages/types/src/triggers.ts`.
**Design:** `Docs/Specs/broadcast-triggers.md`.

No Redis channel: a rule that fires takes a shot (`shots.md`), which uses the camera and OBS channels.

## Socket events

All need a signed-in user, who sees and changes only their own rules. Requests carry their fields in `details`.

| Event                     | Details                                                          | Reply          |
| ------------------------- | ---------------------------------------------------------------- | -------------- |
| `triggers:subscribe`      | none                                                             | `TriggersView` |
| `triggers:unsubscribe`    | none                                                             | none           |
| `triggers:arm`            | `{ armed }`                                                      | `ShotReply`    |
| `triggers:save`           | `{ id?, rule: TriggerRuleInput }`; without `id` it is added last | `ShotReply`    |
| `triggers:enable`         | `{ id, enabled }`                                                | `ShotReply`    |
| `triggers:move`           | `{ id, up }`: one place up or down                               | `ShotReply`    |
| `triggers:delete`         | `{ id }`                                                         | `ShotReply`    |
| `triggers:delay`          | `{ ms }`, 0 to 2000                                              | `ShotReply`    |
| `triggers:changed` (push) | `TriggersView`                                                   |                |

At most 30 rules; names of 1 to 40 characters.

## Conditions

`pit_enter`, `stall_enter`, `stall_leave`, `pit_leave`, `tow`, `repairs` (with `seconds`), `caution`, `green`, `white`, `checkered`, `rain_start`, `rain_stop`, `wet`, `dry`. They are about the car the account's camera computer is in, and its session. Edges and hold times are in the design.

## Firing

A rule fires only on a change seen while the master switch is on. The master switch is held in memory: off at first, after a restart and when the camera computer joins a different subsession.

`switch` takes the rule's shot; `line_up` puts it in `ShotsView.linedUp`. A `switch` rule only lines up for 10 s after the user acts by hand. While the camera computer's driver is in the car, only the scene is switched.
