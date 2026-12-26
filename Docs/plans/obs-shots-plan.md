# Plan: Shots

Design: `Docs/Specs/obs-shots.md`.

Each task is one commit with its tests. Write the test first. Tasks run in order. No desktop client change.

## 1. Contract and types

- `packages/types/src/shots.ts`:
  - `ShotContent { obs: { scene, transition?, durationMs? } | null, camera: { groupName, car } | null }`, where `car` is `{ role: 'us' | 'ahead' | 'behind' | 'leader' } | { number }`. At least one side is set.
  - `SavedShot { id, name, content }`
  - `HistoryEntry { scene, camera: { carNumber, groupName } | null, at }`
  - `ShotsView { saved, computers: { obs, camera }, onAir, canGoBack }`
  - `TakeResult { obs, camera }`: each `null` (don't change) or `{ ok, reason }`.
- `Docs/Specs/contracts/shots.md`: the `shots:*` socket events, limits and outcomes. Limits (my call): 50 saved shots, names of 1 to 40 characters.

## 2. Car roles

- Move the choice of us, ahead, behind and leader out of the web app (`quickTargets`, `classNeighbours`) into one pure function in `packages/types`, used by both sides. The web app's quick targets keep behaving as they do, and their tests stay green.
- `resolveCar(race, car)` returns a car number, or why it cannot (leading, last in class, number not in the session).

## 3. Storage

- Prisma models and a migration: `shots` (user, name unique per user, content as JSON) and `shot_computers` (user, OBS client id, camera client id).
- DAOs in `apps/server/src/dao/`, registered in `DaoList`. Validate the stored JSON when reading it.
- `npm run contract:emit`, `npx prisma migration plan`; commit both.

## 4. Server: saved shots and taking

- `entities/shot-service.ts`:
  - Save, rename, delete and list, for the caller's own shots only.
  - The computer choice, cached in memory. With one of each client, that one is used without a saved choice, so a database outage does not stop a take.
  - `take(userId, content, context)`: `context` holds the cars' race state, session info and the camera clients the caller may command. No socket argument.
  - Resolve the camera group name to its number in the session, then call `CameraService.switchCamera` and `ObsService.switchScene` together. Report each side on its own.
- Tests: each side failing alone; a missing scene, group or car; another user's shot; the database down.

## 5. Server: history and Back

- Keep 20 entries per user in memory. Entries come from takes, from `camera:set` and `obs:set` on the saved computers, and from OBS scene changes that hold for 2 s.
- A scene change the server itself asked for must not be counted a second time as made in OBS.
- Changing a saved computer clears the history.
- `back(userId, context)` takes the previous entry, leaving the camera alone if it has none.
- Tests: iRacing camera changes add nothing; a passing scene adds nothing; a half-failed take; Back twice.

## 6. Socket events

- `events/shots.ts`: `shots:subscribe`, `shots:unsubscribe`, `shots:take`, `shots:back`, `shots:save`, `shots:delete`, `shots:computers`; `shots:changed` pushes the view to the user's room. All need a user.
- `setupShots(app)`, wired in `app.ts` after the camera and OBS services.

## 7. Web app

- `models/shots.model.ts`: the view, the **Next** box (kept per device), filling it from a saved shot, take, back, save.
- `components/shots/shots-panel.tsx`, across the top of Overview when OBS is set up: saved shots, Next, On air, Back, and the computer pickers when there is more than one.
- Mark a shot whose scene or group does not exist now.
- Tests: filling Next sends nothing; each failure message; the marks; the pickers.
- Screenshot at desktop and phone width.

## 8. Wrap up

- `AGENTS.md`: the `shots.md` contract. Design status to implemented, with any deviations.
- Gates: `npm run build && npm run typecheck && npm run lint`, `npm test` (with `DATABASE_TEST_URL`).
- End to end with the fake OBS and fake camera client, plus the simulator for a live session.
- **By hand, by you:** a real broadcast with pit entry, weather and back.
