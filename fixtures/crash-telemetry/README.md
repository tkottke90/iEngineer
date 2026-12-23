# Crash, tow and repair fixtures

Excerpts of real iRacing telemetry, recorded on 2026-12-23 in offline AI races (one car, one track: a Dallara P217 at Daytona road course), for tests and the simulator. What they show is written up in `Docs/Research/crash-telemetry.md`; the design is `Docs/Specs/crash-fixtures-and-simulator.md`.

Each fixture is two files:

- `<name>.jsonl`: one JSON line per recorder event, as `npm run rec:session -- --full` wrote it. `live_entry` and `session_entry` lines carry `fields`, exactly as the client published them to `iracing:telemetry:live` and `iracing:telemetry:session` (SDK names, strings on the wire, arrays as JSON strings). `session_event` and `connection` lines carry a `payload`. `_ts` is the racing PC's clock in ms, so the timing between entries is real. `npm run sim -- --fixture <file>` plays one back.
- `<name>.labels.json`: what happens when, in seconds from the fixture's first entry: `anchors` (`incident_rise`, `tow_start`, `tow_end`, `stall_in`, `repair_start`, `repair_end`, `opt_end`, `stall_out`, `out_of_car`, `in_car`, the player's `surface_change` and pit road edges) and `gaps` (5 s or more with no entries at all). They are read back from the fixture by the report script and checked by hand against the recording's report.

| Fixture                | Variant         | Shows                                                                                                                                                                                                    |
| ---------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tow-repair`           | `tow`           | A light contact, a 92 s tow (via "not in the world"), a 750 s repair and a 42.9 s optional repair. The driver is in the car throughout, so every field is sent.                                          |
| `tow-repair-leave-car` | `tow`           | A 138 s tow straight from the track to the stall, the driver out of the car for 2.6 s, then a 375 s repair and a 14.7 s optional repair.                                                                 |
| `repair-leave-car`     | `tow`           | 5 s out of the car in the middle of a repair: the repair and in-stall fields go missing and the counter resumes where it should be. It starts mid-repair, so its `repair_start` is the first value seen. |
| `drive-in-repair`      | `drive-in`      | A hit that did not stop the car: it drove to the pits, and a 375 s repair began in the stall. Has two gaps with no entries (4.7 and 26 s).                                                               |
| `tow-no-repair`        | `tow-no-repair` | A 179 s tow from the track straight to the stall with the driver in the car, and no repair.                                                                                                              |
| `lobby-gap`            | `tow`           | The driver leaves during a tow: out of the car, then 318 s with no entries at all, then the data resumes, then a second short tow.                                                                       |
| `spin`                 | none            | Two spins with incident points and no stop long enough to be an incident.                                                                                                                                |
| `normal-stop`          | none            | A normal pit stop, 15 s in the stall.                                                                                                                                                                    |

## What was done to them

- **Fields.** Only the fields the server decodes (`scripts/lib/app-fields.mjs`), less per-car arrays the crash cases do not use (positions, lap times, tyre compounds): a decoder reads an absent array as empty. Whatever the client did not send stays absent: with the driver out of the car an entry has about 46 live and 16 session fields, and the repair, stall and speed fields are not among them. A field the decoder starts to read needs adding to `APP_FIELDS` and the fixtures re-cut.
- **Thinned.** Where nothing about the player's car changes, one entry per 2 s per stream; at full rate within 1.5 s of any change. The recordings themselves are about 12 live and 3 session entries per second, not the contract's 60 and 15 (`Docs/Research/crash-telemetry.md`, "Irregularities").
- **Anonymised.** The driver's name, team and iRacing id and the client's id are replaced (`Driver 0`, `fixture-client`). The other drivers are the game's AI.
- **Size.** 0.2 to 1.5 MB each; the longest is a 950 s window with a 750 s repair.

## Re-cutting

`manifest.json` lists each fixture's recording, window and variant. The recordings are in `runs/` (gitignored, local only):

```sh
node scripts/cut-crash-fixtures.mjs            # all of them
node scripts/cut-crash-fixtures.mjs spin       # one
```

A window's quiet middle is thinned, so a changed window or field list changes the labels: look at the labels and the report (`npm run scenario:report`) before committing a re-cut.
