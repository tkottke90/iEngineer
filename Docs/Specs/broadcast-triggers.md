# Design: Broadcast triggers and scene delay

**Status:** Built (2026-12). Camera targets, weather values, the in-car paths and the pit stall conditions are not yet tried on real iRacing.
**Builds on:** [obs-shots.md](./obs-shots.md), [contracts/shots.md](./contracts/shots.md), [contracts/camera.md](./contracts/camera.md).
**Series:** 3 of 3.

## Intent

During a race the broadcaster is often driving, so the broadcast should react on its own: pit lane cameras when the car pits, back to racing when it leaves, something worth watching while it is being repaired, a scenic shot under yellow. The user writes rules that run saved shots, and chooses for each whether it switches by itself or only lines the shot up.

The repair case matters most: viewers should not be left looking at a car in its stall, where almost nothing moves.

## Goals

- Rules of one condition and one shot, set up before the race.
- Each rule switches by itself or lines up, and can be turned off mid-race.
- Rules run with no browser open.
- Camera targets "Most exciting" and "Crashes".
- A configurable delay between the camera and the scene.

## Non-goals

- Conditions joined with and/or; numeric conditions (fuel, gaps, laps) other than repair time; temperature and cloud.
- Delay calibration. OBS captures iRacing on the same PC, so one adjustable delay is enough.
- Replays. Timed return to the previous shot.
- Rules shared between users.

## Anti-goals

- A trigger that undoes what the user has just done by hand.
- A rule firing because something was already true when it was switched on.
- A tow or reset treated as a pit stop.
- A broadcast moved by rules the user thought were off.

## Approaches

| Approach                                                        | Trade-off                                                                               |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Fixed pit triggers                                              | Quick and hard to get wrong; every new event is a code change. Recommended, not chosen. |
| **Rule builder, fixed list of conditions** (chosen by the user) | Any condition with any shot, any number of times. More to build and test.               |
| Rule builder over free expressions                              | Most flexible; the Metric Builder's expressions read stored history, not the live race. |

## Rules

A rule has a name, one condition, one saved shot, a mode (**Switch** or **Line up**) and an on/off switch. Rules belong to the account and are ordered; the order is their priority. At most 30.

| Condition                  | Fires when                                                                                                                                    | Held for |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Pit road: enters           | The car goes onto pit road. Not by a tow.                                                                                                     | 1 s      |
| Pit stall: enters          | The car arrives in its stall (iRacing's track surface). Not by a tow.                                                                         | 0.5 s    |
| Pit stall: leaves          | The car leaves its stall, however it got there.                                                                                               | 0.5 s    |
| Pit road: leaves           | The car leaves pit road, however it got there.                                                                                                | 1 s      |
| Tow starts                 | The server's tow detection says the car is being towed.                                                                                       | none     |
| Repairs start              | The car is on pit road with more required repair time than the rule's threshold (default 30 s). Once per stop. Optional repairs do not count. | none     |
| Caution                    | The full-course caution comes out.                                                                                                            | 1 s      |
| Green                      | Green returns after a caution.                                                                                                                | 1 s      |
| White flag, Chequered flag | The flag comes out.                                                                                                                           | 1 s      |
| Rain: starts, stops        | Precipitation goes above zero, or back to zero.                                                                                               | 30 s     |
| Track: declared wet, dry   | The declaration changes.                                                                                                                      | 30 s     |

"The car" is the car the account's camera computer is in (the computers chosen for shots). See "Calls made after review".

### Firing

- Only on a change seen while the rule is on. Turning on a rule or the master switch fires nothing.
- A **Switch** rule takes its shot as if the user pressed it: the same sides, failures, history and **Back**.
- If the user took a shot, pressed a camera button, pressed **Back** or changed scene in OBS in the last 10 s, a **Switch** rule only lines up.
- When several rules fire at once, the highest in the list acts and the others are skipped. Rules firing at different times each act, so a repairs rule takes over from a pit entry rule when the repair time appears.
- A rule whose shot was deleted does nothing and is marked.
- A condition with no data (an older client, nobody sending it) does not fire, and the rule is marked.

### While driving

Tried on the user's PC: while they drive, iRacing locks the view to their car; from the session screen the camera can be controlled. So while the camera computer's driver is in the car, a rule switches the scene only. That is reported as skipped, not as a failure.

A **Tow** or **Repairs** rule keeps its camera move waiting: if the driver leaves the car while it is still in the pits, the camera is switched then. It is dropped when the car leaves pit road, another rule takes a shot, the user takes one or picks a camera, or the master switch goes off.

### The master switch

**Triggers on/off** covers all rules. It is off at first, off again after a server restart, and turns off when the camera computer joins a different session.

## Scene delay

"Change the scene N ms after the camera", 0 to 2000, default 0, saved to the account. It applies to every take, by hand or by rule, including **Back**, when both sides change.

## Camera targets

"Most exciting" and "Crashes" join Us, Ahead, Behind and Leader: as camera buttons and as a shot's car. iRacing picks the car (`irsdk_csFocusAtExiting`, `irsdk_csFocusAtIncident`), so the server does not look for it. This needs a new camera command and a new client; an older client shows them unavailable.

"Crashes" may rest on an old incident when nothing is happening.

## UI

### Overview

A **Triggers · On/Off** button in the sub-header, with ⚠ when a rule that is on has a problem. It opens a drawer like Race Control's Camera drawer (non-modal, down the right side):

```
Triggers                                  ✕
All rules [ ON ]
Last: Pit entry → Pit stop, 0:42 ago
[on]  Pit entry     Switch
[off] Rain          Line up
Edit rules in Broadcast →
```

The last line also says when a rule only lined up, or a side failed. The drawer turns rules on and off; it does not edit them.

A lined-up shot fills **Next** on every open device, labelled with the rule's name. **Take** works as usual. A newer one replaces it.

### Broadcast tab

A new Stream Control tab beside Overview, Overlays and Styles. It holds a **Triggers** panel, with room for later broadcast settings:

```
Triggers                                          [ ON ]
Scene after camera [ 0 ] ms

↕ [on]  Pit entry   Pit road: enters   Pit stop   Switch   ✎ 🗑
↕ [on]  Tow         Tow starts         Repairs    Switch   ✎ 🗑
↕ [off] Rain        Rain: starts       Weather    Line up  ✎ 🗑
                                                 [ + Add rule ]
```

Both pages work on a phone.

## Constraints

- The database is never on the live path: rules and saved shots are held in memory for firing; editing them fails with a message while the database is down.
- Weather values (`Precipitation`, `TrackWetness`, `WeatherDeclaredWet`) reach the server only while the sending client's driver is in the car. Weather rules need them sent as field data by a new client, and read by the server.
- Required repair time comes from the driver's own client.
- Minor release: a new table and settings, additive events and command.

## Testing

- Server: the waiting camera move; each condition's edge and hold, nothing on enable, tow against pit entry, the 10 s rule, priority, the master switch, delay order.
- Web: the button, drawer, Broadcast tab, lined-up shots.
- With the simulator (it can pit, crash, tow and throw a caution) and the fake clients.
- By hand on Windows: the camera targets, weather values, a real race.

## Left to the builder

Table, event and command shapes; how the server follows the camera computer's car without a browser; styling within the theme.

## Calls made after review

- **Which car.** The chosen camera computer's player car. The choice is required when more than one client could be meant. At fire time the server applies the access check a page would (the user's own or a team-mate's car; an admin, any).
- **A different session** means a different subsession. The master switch stays on from practice to qualifying to race, and through short disconnects.
- **Pit edges.** "Enters" needs the car to have driven on from the track. "Leaves" needs it to be on track and off pit road afterwards. Appearing in or leaving the world (garage, reset, driver out, session start) fires neither.
- **Lined-up shots.** The server holds one, also shown to devices that connect later. It replaces **Next**, hand edits included, since nothing on air changes. Any take, a newer one or the master switch going off clears it.
- **Most exciting and Crashes in history** are stored as the target, so **Back** selects the target again. **On air** shows the car iRacing reports.

## As built

- The Overview button shows once OBS control is set up, like the shots panel. The Broadcast tab always shows.
- Rules are edited in a dialog and reordered with ↑ and ↓.
- A change must hold in both directions before it counts, so a flicker at the pit line fires neither pit rule.
- "No data" is judged from the car being followed now, so it also shows when no camera computer is in a session.
