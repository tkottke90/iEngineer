# Design: Preferences

**Status:** Implemented 2026-12-18 (see Results).
**Scope:**

- `packages/types`: the preferences schema and its defaults.
- `apps/server`: three columns, the user's chosen name and preferences on the user DTO, routes for the name, the preferences and the user's clients, a client's last-seen time, and unlinking the iRacing ID without dropping its sessions.
- `apps/frontend`: the `/preferences` page (General and Streaming), the streaming switch and the account's stream URL wherever they apply.

**Builds on:**

- `Docs/Notes/preferences.notes.md`, priorities 1 and 2;
- `Docs/Specs/session-bindings.md` §3 (changed here), `iracing-account-link.md`, `desktop-identity.md`, `contracts/camera.md` (presence).

## Intent

A signed-in user manages their own settings in one place, reached from the avatar menu, and those settings follow them to every browser they sign in to. The first two sections are General (name, iRacing account, desktop clients) and Streaming (hiding the streaming features, the stream URL).

## Non-goals

- **The "later" sections** of the notes: Race Control's Auto opt-in, the spotter's filters, the Insights drawer's tabs, pit loss per track, naming a client, adding one by id.
- **Unique display names.**
- **Blocking Stream Control.** Hidden from the menus only; its URLs and overlay URLs keep working.
- **Changing `acceptIracing`.** Switching to a different ID still replaces the old ID's sessions, and taking an ID from another user still removes theirs (`session-bindings.md` §3). Only Clear changes.

## Decisions

- **Scope:** General and Streaming in one spec.
- **Name:** a chosen name overrides the sign-in name everywhere and can be reset to it. Names need not be unique.
- **Clear iRacing ID:** sessions already bound stay; only new ones stop.
- **Clients:** connected from presence, a stored last-seen time, and Remove.
- **Streaming off:** out of sight (menus and the camera drawer), still reachable by URL.
- **Stream URL:** one per account, which a browser can override for itself.
- **Storage (approach A):** one `preferences` JSONB column on `users`, validated by a shared schema; the chosen name in a column of its own.
  - Rejected: a `user_preferences` table keyed by name (B), more machinery for two settings, with validation still in code.
  - Rejected: a typed column per setting (C), a migration and DTO change for every new one, and a poor fit for the structured "later" settings.
- **Layout (option A):** tabs, one section per URL (`/preferences/general`, `/preferences/streaming`).

## 1. Storage and the server

### Schema (one migration)

| Column                   | Type                              | Meaning                                                                                                      |
| ------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `users.chosen_name`      | `text`, nullable                  | The name the user picked; null is "use my sign-in name".                                                     |
| `users.preferences`      | `jsonb`, not null, default `'{}'` | Only the keys the user changed.                                                                              |
| `clients.last_seen_at`   | `timestamptz`, nullable           | The last time the client's presence was seen; null is never.                                                 |
| `clients.client_version` | `text`, nullable                  | The version the client sent when it last registered; null is unknown (added by `client-version-display.md`). |

### The preferences schema (`packages/types/src/preferences.ts`)

- **`PreferencesSchema`** (zod), every key with its default:

  ```ts
  {
    streaming: {
      enabled: boolean; // default true
      url: string | null; // default null; http(s), at most 2,048 characters
    }
  }
  ```

- **`resolvePreferences(stored: unknown): Preferences`** reads stored JSON against the defaults, key by key. An unknown key is dropped and an invalid value falls back to its default, so a bad row never breaks sign-in.
- **`PreferencesPatchSchema`**: the same keys, deep-partial and strict (an unknown key is refused). `null` resets a key to its default; for `streaming.url`, whose default is null, the two are the same.
- A new preference is an edit to this schema, with no migration.

### The user DTO

- **`displayName`:** `chosen_name`, else the token's `name`, else its `preferred_username`, else the stored `displayName`.
- **`signInName`** (new): the same without `chosen_name`, so the page can offer the way back.
- **`preferences`** (new): `resolvePreferences(users.preferences)`, with every default filled in.
- `GET /api/v1/auth/me` carries both, so the app knows whether to show Stream Control before it renders.
- **Other users' names:** the user list for sharing (`GET /api/v1/users`) and overlay and style owners read `chosen_name`, else the stored `displayName`.

### Routes

All are signed-in web routes (`requireUser`). Each change answers the updated user DTO.

| Route                                       | Body                                | Answer                                                                                                        |
| ------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `PATCH /api/v1/users/me`                    | `{ "displayName": string \| null }` | The user. `null` clears the chosen name.                                                                      |
| `PATCH /api/v1/users/me/preferences`        | a `PreferencesPatchSchema` object   | The user. Deep-merged in one `UPDATE`.                                                                        |
| `GET /api/v1/users/me/clients`              |                                     | `{ clients: [{ clientId, registeredAt, lastSeenAt, connected, clientVersion }] }`, newest registration first. |
| `DELETE /api/v1/users/me/clients/:clientId` |                                     | `204`. Unregisters the client and revokes its Redis credentials.                                              |

- **The name:** trimmed; 1 to 64 characters; control characters refused. A bad name answers `400 invalid` with the reason.
- **Preferences:** a bad key or value answers `400 invalid` with its path (for example `streaming.url`).
- **`connected`** is whether the camera service's current presence holds the client.
- **DELETE** uses the desktop route's pair (`clients.unregister`, then `clientCredentials.revoke`). A client that is not the caller's answers `404`.
  It also remembers the removal, so the running app cannot register itself again (`contracts/desktop-identity.md`).

### Last seen

- `CameraService.refreshPresence` already polls presence every second. For each client it finds, it records the time, and `clients.last_seen_at` is written at most once a minute per client, as one batched `UPDATE`.
- The write is off the poll's path: a failure is logged and retried on the next minute; the poll and camera commands carry on. PostgreSQL stays off the live path.

### Unlinking the iRacing ID

- `unlinkIracing` clears `iracing_id` and `iracing_name` and **keeps** the user's `iracing_id` bindings. `session-bindings.md` §3's table changes to "none" for `unlinkIracing`.
- The sessions stay in the explorer, the history and the live view: a live session bound through the old ID stays the user's.
- **Consequence:** if another account later links the same ID, its backfill binds those sessions to it as well, and both users see them. If the same user links it again, the backfill adds only the sessions found since (`ON CONFLICT DO NOTHING`).
- `onIracingChange` still runs, so the `iracing_id → userId` index stops binding new sessions to the user.

## 2. The page

**Where:**

- `/preferences` redirects to `/preferences/general`; `/preferences/streaming` is the other tab.
- A `PreferencesLayout` (the pattern of `DataExplorerLayout`) holds the tabs General | Streaming (later Driving, and Discord: `Docs/Specs/discord-core.md`).
- It stays out of the header nav, the launcher and the phone tab bar; the user menu's Preferences item (already there) opens it.

**One source for the browser:** the user model (`models/user.model.ts`) reads `preferences` and `signInName`. Every change answers the updated user, which replaces the model's, so the header, the menus and the drawer follow without a reload.

### General

- **Display name:**
  - a field with Save; the server's errors appear under it;
  - "Shown to others in sharing and on overlays you own.";
  - once a name is chosen: "Use my sign-in name (Jane Doe)", which sends `null`.
- **iRacing account:**
  - the linked ID and driver name, and Clear;
  - Clear asks to confirm: "New sessions with this ID will no longer be added. Sessions already found stay yours.";
  - a pending sighting shows Accept and Dismiss, reusing `components/layout/iracing-account.tsx`;
  - with none linked: "Sign in from the iEngineer desktop app while iRacing runs to link your account."
- **Desktop clients:**
  - a table from `md`, cards below it: the id's first 8 characters (the full id as a tooltip), the registration date, the app's version ("v1.3.0", or "—" while unknown; `client-version-display.md`), and "● Connected" or "Last seen <date, time>" ("Never seen" when null);
  - reloaded every 10 s while the tab is visible, for the connected state;
  - Remove asks to confirm: "The app on that PC loses its connection and must sign in again to reconnect.";
  - with none: "Sign in from the iEngineer desktop app to add one."
- **The user menu** keeps the ID and the pending prompt; its Unlink becomes "Manage in Preferences" (to `/preferences/general`).

### Streaming

- **Streaming features**, a switch:
  - it saves at once; a failed save puts it back and shows the error;
  - "Off hides Stream Control from the menus and the camera drawer in Race Control. Overlay URLs in OBS keep working."
- **Stream URL:**
  - the account's URL, with Save and Clear;
  - "Played in the camera drawer and on the Stream Control overview, in every browser you sign in to.";
  - when this browser has its own: "This browser uses its own: <url>", and "Use the account's", which clears it.

## 3. What the preferences change

**Streaming off** (`preferences.streaming.enabled === false`):

- `sections.ts` gains `visibleSections(preferences)`, which leaves out Stream Control. The Home launcher, the header nav and the phone tab bar read it.
- Race Control renders neither the camera drawer nor its toggle.
- `/stream-control/*` still opens if typed or bookmarked; overlay and OBS URLs are untouched.

**The stream URL:**

- **The URL the players use** is this browser's own (the existing `iengineer.camera.stream-url`), else the account's, else none. Nothing migrates: a browser that has one keeps it as its own.
- **The camera drawer's form** saves to the account by default. An "Only this browser" checkbox saves to this browser instead. A "this browser" tag shows when the browser's own URL is the one playing.
- **The Stream Control overview** reads the same value through `use-camera-control.ts`.

## 4. Testing and rollout

### Server (Mocha, tagged)

- **`[unit]`:**
  - `resolvePreferences`: defaults, an unknown key dropped, an invalid value falling back;
  - `PreferencesPatchSchema`: deep-partial, strict, `null` resetting;
  - the name: trimming, 1 to 64 characters, control characters refused;
  - `toUserDTO`: the chosen name over the claims, `signInName` from the claims, the stored name for a token without either, `preferences` resolved.
- **`[orchestration]`:**
  - `PATCH /me`: set and clear; `400` for a bad name;
  - `PATCH /me/preferences`: merged; `400` with the path;
  - `GET /me/clients`: `connected` from presence;
  - `DELETE /me/clients/:id`: unregistered and revoked; `404` for another user's client;
  - last seen: at most once a minute per client; a failed write logged, the poll unaffected;
  - unlinking keeps the bindings and still calls `onIracingChange`.
- **`[external-orchestration]`:** the DAO's SQL for the preferences merge, `chosen_name`, `last_seen_at`, unlinking without the delete, and the user list reading `chosen_name`.
- **Integration (a disposable database):** the migration on existing users; the merge in PostgreSQL; unlinking keeps the `iracing_id` rows.

### Frontend (Vitest)

- **The layout:** the tabs and the redirect.
- **General:**
  - the name: save, errors, "Use my sign-in name";
  - the iRacing account: Clear with its confirm; pending Accept and Dismiss;
  - the clients: table, cards, empty state; the reload only while visible; Remove with its confirm.
- **Streaming:**
  - the switch: saved, and put back on failure;
  - `visibleSections`, read by the launcher, the header nav and the tab bar;
  - no camera drawer when off;
  - the URL: the account's; this browser's winning; "Use the account's"; the drawer's "Only this browser".
- **The user menu:** "Manage in Preferences".

### End to end (a disposable stack: database, Redis, the server, the stub OIDC, Vite, Chrome)

1. Jane changes her name; John's share dialog shows the new one; she goes back to her sign-in name.
2. Jane clears her iRacing ID; her past sessions stay in the explorer.
3. A simulated client shows Connected; once stopped, "Last seen". Remove revokes its Redis user: the simulator's next write is refused.
4. Streaming off: Stream Control leaves the launcher, the header and the tab bar, and the camera drawer is gone; a second browser signed in as Jane sees the same.
5. The account's stream URL plays in both browsers; one sets its own and the other is unchanged.
6. At 390 px no sideways scroll; no page errors.

### Rollout

- One migration; existing users get the defaults, so nothing changes until they act.
- No config change.

### Docs

- `session-bindings.md` §3: unlinking keeps the bindings, and the shared-ID consequence.
- `desktop-identity.md`: the web routes for the user's clients.
- `apps/server/AGENTS.md`: preferences are keys in `PreferencesSchema`, never columns; the chosen name and `resolvePreferences`.
- `apps/frontend/AGENTS.md`: the page, `visibleSections`, the stream URL's order.
- `Docs/Notes/preferences.notes.md`: both items done, and the open questions answered.

## Results

Implemented on `feat/preferences` in five steps:

- `729d999`: the name, the preferences storage and the DTO;
- `34fdaef`: the clients on the web and their last-seen time;
- `c2938a6`: Clear keeps the sessions;
- `9580693`: the page and General;
- `e491405`: Streaming.

Then the docs: `session-bindings.md` §3, `desktop-identity.md`, both AGENTS files and the notes.

**Tests.**

- **Pass:** 3,194 server unit tests, 60 `packages/types` tests and 1,506 frontend tests. The PostgreSQL integration suites pass, apart from two persistence cases that failed before this work.
- **Server:**
  - the patch schema and the merge (`null` resets, an emptied group is dropped);
  - the name rules (trimmed, 1 to 64 characters, no control characters);
  - `toUserDTO` (the chosen name, `signInName`, resolved preferences);
  - the routes, including `400` with the path and `404` for another user's client;
  - `renameUser` and the store's `COALESCE` selects;
  - `ClientLastSeen` (newest sighting, grouping by time, keeping sightings after a failed write, the timer, the stop flush), and the camera's `onSeen` (a throw leaves the poll alone);
  - `forgetIracing` (the live member stays, new driving no longer binds).
- **Integration (PostgreSQL):**
  - the migration's columns and defaults;
  - the merge, including two patches at once;
  - the chosen name;
  - `findByUser` and `touchLastSeen`;
  - unlinking keeps the `iracing_id` rows. Another user who links the same account is bound to those sessions too, and linking it again adds nothing twice.
- **Frontend:**
  - the model and services;
  - the layout and redirect;
  - General: the name, Clear, and the clients table, cards, reload while visible and Remove;
  - Streaming: the switch and its revert, the account URL, "Use the account's";
  - `visibleSections` in the launcher, the header and the tab bar;
  - Race Control without the drawer;
  - the drawer's account and browser URLs, "Only this browser", Remove of either, and a failed save;
  - the user menu's link.

**End to end** (a fresh database, Redis on 6390 issuing client users, the server, the stub OIDC, Vite and headless Chrome; 28 of 28 checks):

1. **The name.**
   - Jane's chosen name reached John's share list and her overlay.
   - "Use my sign-in name" restored it.
2. **The iRacing account.**
   - A simulated session through Jane's client linked iRacing ID 4242. Clear, after its confirm, unlinked it.
   - Both bindings (`client`, `iracing_id`) stayed, and the session stayed in her list.
3. **Clients.**
   - Registering issued `client-<id>`.
   - The fake camera client showed "● Connected". After it stopped, "Last seen 18 Dec, 15:40" and `last_seen_at` were written.
   - Remove, after its confirm, deleted the Redis user and the row.
4. **Streaming off.**
   - Stream Control left the launcher and the header, and a second browser's tab bar at 390 px.
   - Race Control had no Camera toggle.
   - `/stream-control/overview` still opened.
5. **The stream URL.**
   - The account's URL played in both browsers.
   - "Only this browser" changed one only, tagged "this browser", and the Streaming tab showed it.
6. **Pages.** No sideways scroll at 390 px; no page errors.

**Found end to end and fixed:** the iRacing panel repeated its title; `IracingAccount` takes `titled={false}` there.

**Deviations from the spec.**

- **Clearing doesn't call `onIracingChange`.** For each live session the old account drives in, it removes the user from the live hash, which would contradict "a live session bound through the old ID stays the user's". Unlinking calls the new `SessionMembership.forgetIracing` instead, which only stops new bindings.
- **The schemas are split.** `packages/types` and the frontend have no zod. `packages/types/src/preferences.ts` holds the types, the defaults, a hand-written `resolvePreferences`, `PreferencesPatch` and `isStreamUrl` (moved from the camera utils, now with the 2,048-character limit). The strict zod patch schema is on the server (`src/utils/preferences.utils.ts`).
- **The overlay store caches names.** Its selects read `COALESCE(chosen_name, "displayName")`, and `PATCH /me` calls `overlays.renameUser` so cached owners and viewers follow without a reload. The desktop routes also answer the chosen name.
- **No integration test on existing rows.** Nothing migrates from a previous ref with rows in place. The new columns are nullable or defaulted, so the suite checks a user inserted after the migration.
- **Decided while building the drawer.** Saving a stream URL to the account also drops this browser's own, so the saved one plays. "Remove" in the drawer clears whichever URL is playing.
- **The user menu.** Its Unlink and its dialog are gone; it links to Preferences.
