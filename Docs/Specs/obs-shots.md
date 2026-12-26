# Design: Shots (OBS scene and iRacing camera together)

**Status:** Implemented; tried by hand, not confirmed in a real broadcast. Results and deviations are at the end.
**Issue:** #21 (OBS control).
**Builds on:** [obs-connection.md](./obs-connection.md), [contracts/camera.md](./contracts/camera.md), [contracts/obs.md](./contracts/obs.md).
**Series:** 2 of 3. Spec 1 is connection and manual switching; spec 3 is delay calibration and game-data triggers.

## Intent

A broadcaster often needs the OBS scene and the iRacing camera to change together: pit lane cameras with a stint graphic when the car pits, a blimp view with a weather graphic, and back to racing afterwards. Today that is two controls and several presses, at a busy moment.

A **shot** is that pairing. The user takes a saved shot, adjusts one for this once, or builds one live, and can save what they built.

## Goals

- Line up a shot without changing anything on air, then take it with one press.
- Save, load, change, rename and delete shots.
- Show what is on air (scene, car, camera group) and since when.
- Go back to what was on air before, and back again.

## Non-goals

- Automatic switching on game events, and any delay between camera and scene (spec 3). Spec 3 must be able to take a shot with no browser open.
- Replays and replay timing.
- Sharing shots between users. History beyond the current broadcast.
- Replacing the direct camera and OBS controls. They stay.

## Anti-goals

- A press that reports success when half of the shot did not happen.
- Lining up a shot that changes anything on air.
- Saved shots that stop working in the next race because a car number or camera group number changed.

## Approaches

| Approach                                              | Trade-off                                                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A. The server takes the shot (chosen by the user)** | Saved shots belong to the account. Spec 3's triggers can take a shot with no browser open, and every device shows the same state. More to build. |
| B. The browser sends both commands                    | Quicker. Automation would be rebuilt on the server, and history would cover only one tab.                                                        |

Having the desktop client take it was ruled out: the PC with the camera and the PC with OBS may differ.

## Decided with the user

- Scene and camera change together.
- Saved shots, changing them on the spot, and building shots live are all needed, with saving.
- The server takes the shot.
- One OBS computer and one camera computer, saved to the account.
- History holds what the user chose in iEngineer, plus scene changes made in OBS. Camera changes iRacing makes are not recorded.

## Proposed behaviour (my calls, check these)

### What a shot holds

| Part   | Value                                                                |
| ------ | -------------------------------------------------------------------- |
| OBS    | A scene, with an optional transition and duration; or "don't change" |
| Camera | A camera group, stored **by name**, and a car; or "don't change"     |
| Car    | A role (**us**, **ahead**, **behind**, **leader**) or a car number   |
| Name   | Only when saved; unique for the user                                 |

- **us** is the camera computer's car. **ahead** and **behind** are its neighbours in class, and **leader** is the class leader, as the camera quick targets mean them today. Roles are resolved when the shot is taken.
- A saved car number works while that number is in the session.
- At least one side must be set.
- Which computer gets each command is not part of the shot (see below).

### Which computers

The shots panel uses one OBS computer and one camera computer, saved to the account, so every device and spec 3 agree. With only one of each there is nothing to pick. With more, the panel shows a picker for each, and a change applies on all devices and clears the history. The direct OBS and camera controls keep their own per-device pickers.

### The page

On Stream Control's Overview, one panel across the top, above the two columns. It appears when OBS control is set up, like the OBS panel. It is usable on a phone.

```
Shots:  [Pit stop] [Racing] [Weather] [+]

Next:   scene [Weather ▾]  transition [Fade ▾]  camera [Blimp ▾]  car [us ▾]
        [ TAKE ]   [ Save ]   [ Save as… ]

On air: Racing Cam · #7 Us · TV1 · 4:12                    [ ↩ Back ]
```

- Pressing a saved shot fills **Next**. It does not take it.
- Changes in **Next** affect only this take until **Save** is pressed.
- **Next** belongs to the device. Saved shots, **On air** and **Back** are the same on all of the user's devices.
- A shot that names a scene or camera group that does not exist now is marked. Taking it reports that side as failed.

### Taking

- The server sends the camera command and the OBS switch at the same moment.
- Each side succeeds or fails alone. The page names the side that failed and why. A side that worked is not undone.
- Permissions are unchanged: OBS is the user's own client; the camera computer can be commanded only while it is in the car the pressing page views, and its own opt-in still applies.
- With no live session or no camera client, the camera side is unavailable and the scene side still works.

### On air and Back

- **On air** is what is reported, not what was asked for: the scene from the OBS computer, and the car and camera group from the camera computer's live values, whoever changed them.
- A history entry is a scene plus the last camera (car number and group) chosen in iEngineer. One is added by a shot, by a direct control acting on the saved computers, and by a scene change made in OBS that holds for 2 seconds.
- Camera changes made inside iRacing, by the user or its auto cameras, add nothing and cannot be returned to.
- A shot with one side failed records only what did happen.
- **Back** takes the previous entry. If no camera had been chosen by then, it leaves the camera alone. Pressing it again returns.
- The server keeps the last 20 entries per user in memory. A restart clears them.

### When things are down

- The database is never needed to take a shot: the page sends the shot's contents, not a reference to it. With the database down, saving fails with a message.

## Release

**Minor.** Additive: a new table, new events. No change to the desktop client is expected.

## Testing

- Server: role resolution, each side failing alone, ownership of saved shots and history, what does and does not add to history, the 2 second rule, Back twice.
- Web: lining up changes nothing; marked shots; each failure message.
- By hand: a real broadcast with pit entry, weather and back.

## Left to the builder

The table and event shapes, how the server learns the viewed car's neighbours, debounce details, and styling within the theme.

## Results and deviations

- After testing, the separate OBS scene buttons were removed as redundant: the shots panel is the only way to switch a scene from the web app, and it shows why OBS is unavailable. The camera controls stay.

Run on Linux with the session simulator and the fake camera and OBS client: a browser saved two shots, took them and went back. The simulator does not follow camera commands, so the live camera did not change there; the commands sent were checked instead.

- "Since when" counts from the last change that entered the history. A camera change made in iRacing does not reset it.
- The shared car logic covers us, ahead, behind and leader. The "trouble" quick target is not a shot role.
- The camera computer is chosen from the clients in the viewed car, so a saved choice outside that car shows the picker's "Choose…" and the camera side fails with the reason.
