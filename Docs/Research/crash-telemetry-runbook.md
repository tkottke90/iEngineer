# Runbook: staged crash, tow and repair runs

**For:** the developer, at the sim, with the server running. **Design:** `Docs/Specs/crash-telemetry-capture.md`, which says what each run is for and what is done with the recordings. **Tools:** `npm run rec:session -- --full` (the recorder), `npm run ibt:extract`, `npm run scenario:report`. Try the report on invented data first with `scripts/lib/synthetic-run.mjs` if you want to see its output before you have a recording.

The steps name iRacing's menus and options from memory of the game. Anything marked **(confirm)** may be labelled differently in your version; run 1 is a dry run, and the runbook is corrected from it before the others. If a step cannot be done as written, write down what you did instead.

### Pre-flight (once)

1. **Stack.** Start the server (`npm run dev:server`) and Redis (`npm run setup` if the containers are down). Start the Tauri client on the racing PC, signed in and registered, so it holds its Redis credentials. Confirm the client shows it is publishing.
2. **Recorder.** On a machine that can reach Redis, as a Redis user that can read the telemetry streams (the default user is off; the server's own user works, e.g. `REDIS_URL=redis://iengineer-server:iengineer-server-dev@localhost:6379` on the dev stack): `npm run rec:session -- --full --out runs/run-N.jsonl`, with `N` the run number (`runs/` is gitignored; only trimmed fixtures are committed). Check that the heartbeat lines show entries on both telemetry streams. Stop with Ctrl+C.
3. **Disk telemetry.** Start the `.ibt` log (Alt+L by default **(confirm)**) once you are in the car each run, and stop it at the end. The file lands in iRacing's `telemetry` folder under Documents.
4. **Session.** Create an offline AI race **(confirm: the menu is "AI Racing")**:
   - a car and track you know well, one lap or a few minutes long;
   - 5 to 10 AI cars, so there are other cars in the arrays;
   - **incident limit off**, so a crash cannot disqualify you;
   - **damage model full**, and mechanical failures off **(confirm both)**;
   - fast repairs available **(confirm where this is set)**; the runs below that use one need it.
5. **Wall clock.** Note the time you start each run. The recording and the `.ibt` carry their own times, and this is the cross-check.
6. **Notes.** Keep a text file. After each run write: the run number, the lap and rough time of the crash, what the pit menu showed (repair time, the optional time, whether a fast repair was on the menu), anything unexpected. Anything typed into the recorder's terminal also lands in the recording.

### Run card template

- **Purpose:** the scenario and the question it answers.
- **Setup:** only what differs from pre-flight.
- **Do this:** numbered steps, each with what you should see, how long to wait, and what to leave alone.
- **Write down:** what goes in the notes file.
- **Stop:** how to end the run so the recording closes and the `.ibt` finalises.
- **Check:** a one-line sanity check on the recording.

### Run 1: hard hit on track, tow, full repair (the dry run)

_Purpose:_ scenarios 1 to 4 end to end. Answers questions 1, 2 and 5.
_Setup:_ none beyond pre-flight.

1. Start the recorder. Join the session and get into the car. Start the `.ibt` log. Note the time.
2. Drive one and a half laps at a normal pace, so the recording has a clean baseline.
3. Pick a corner far from the pits. Hit the wall hard enough to stop with heavy damage. Note the time and the lap.
4. Do not touch the controls for about 10 seconds. You should see the car stop and the game offer a tow or a way back **(confirm what it offers)**.
5. Take the tow. Do not use reset to pits. Wait until the car is in its stall.
6. In the stall, open the pit menu and read the repair time and the optional time. Write both down. Do not request a fast repair. Let the repair finish on its own; do not leave the stall early.
7. When the repair completes and the car is released, leave the stall, rejoin, and drive one full lap at normal pace.
8. Stop the `.ibt` log. Stop the recorder with Ctrl+C.

_Write down:_ the times of steps 3, 5, 6 and 7; the two repair times as the menu showed them; the tow time if the game showed one.
_Check:_ the recording has a line where `PlayerCarTowTime` is above 0.

### Run 2: hit at pit entry or on pit road

_Purpose:_ a crash near the pits, to see whether a tow still happens and whether the car arrives by tow or by itself. Question 4.

1. As run 1, steps 1 and 2, but plan to hit the wall at pit entry or the entry road. Note the time.
2. Hit it hard enough to stop with heavy damage. Wait 10 seconds without touching the controls.
3. Do whatever the game offers. If it offers a tow, take it; if you can drive the damaged car to your stall, do that. Write down which.
4. Let the repair finish, rejoin, and drive one lap. Stop the log and the recorder.

_Write down:_ where you hit, what the game offered, which you chose.

### Run 3: light contact

_Purpose:_ does a light hit raise the incident count, and does it start a tow or a repair? Question 4.

1. As run 1, steps 1 and 2.
2. Rub the wall or an AI car at low speed, enough to be counted as contact but not to disable the car. Note the time. Drive on.
3. If the pit menu shows a repair time, enter the pits and note it; let any repair finish. If not, drive one more lap. Stop the log and the recorder.

_Write down:_ what you hit, how hard, whether the pit menu showed a repair time.

### Run 4: damaged, drive to the pits yourself

_Purpose:_ the car skips Towed. Scenarios 1, 3 and 4 without 2.

1. As run 1, steps 1 and 2.
2. Hit the wall with enough damage that the pit menu shows a repair time, but not so hard that you stop. Note the time.
3. Drive to the pits yourself. Before pit entry, open the pit menu and write down the repair time. Stop in the stall.
4. Let the repair finish. Rejoin and drive one lap. Stop the log and the recorder.

_Write down:_ the repair time on track, before the stall; whether it matched what the stall showed. This is #54's first question.
_Check:_ no line has `PlayerCarTowTime` above 0.

### Run 5: tow, then fast repair

_Purpose:_ what a fast repair does to the repair times. Question 3.
_Setup:_ fast repairs available **(confirm)**.

1. As run 1, steps 1 to 5.
2. In the stall, before the repair starts, request a fast repair through the pit menu **(confirm: the pit command is the fast repair option)**. Write down the repair times before and after you request it.
3. Let the stop finish, rejoin and drive one lap. Stop the log and the recorder.

_Write down:_ the repair times before and after the fast repair, and whether the menu allows both.

### Run 6: spin and recover (false-positive check)

_Purpose:_ a spin with no damage must not look like an accident-tow-repair. Near-miss 1.

1. As run 1, steps 1 and 2.
2. Spin the car on track without hitting anything, stop for about 5 seconds, then drive on. Note the time.
3. Do it once more, with two wheels in the grass. Drive one more lap. Stop the log and the recorder.

_Write down:_ both times; whether you saw an incident point.

### Run 7: normal pit stop (baseline)

_Purpose:_ the same pit road and stall signals with no incident, as a baseline for the dwell. Near-miss 2.

1. As run 1, steps 1 and 2.
2. Pit for fuel only. Stay in the stall for the normal stop. Rejoin, drive a lap. Stop the log and the recorder.
3. Repeat with tyres and fuel, in the same recording if you like, noting each time.

_Write down:_ the times of each stop; the pit menu's repair times, which should be 0.

### Run 8: an AI car crashes while you watch

_Purpose:_ the inferred view of someone else's crash. There is no direct view, so this checks the classifier's false negatives and positives on other cars.

1. Start the recorder and join the race. Do not start the `.ibt` log unless you want your own laps.
2. Stay out of trouble and watch the AI cars. Note the time of any AI crash or tow you see, and the car number. Offline AI races differ in how often they crash, so drive for at least 15 laps, or until at least two AI cars have crashed.
3. Stop the recorder.

_Write down:_ the time, the car number and what the AI car did.

### Run 9 (optional): out of the car during a repair

_Purpose:_ what the streams look like while the player is not in the car with damage, for #54's teammate case. Question 5.

1. As run 1, steps 1 to 5.
2. While the car is in its stall and the repair is under way, get out of the car (to the garage, **confirm the key**). Note the time. Wait 30 seconds.
3. Return to the car, let the repair finish, rejoin and drive one lap. Stop the log and the recorder.

_Write down:_ both times; what the pit menu showed when you came back.

### After the runs

Keep each `runs/run-N.jsonl`, the `.ibt` and the notes file together. Run `npm run ibt:extract` on each `.ibt`, then `npm run scenario:report` on each recording.
