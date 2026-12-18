# Design: Preferences

**Status:** Approved 2026-12-18, not yet implemented.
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

| Column | Type | Meaning |
| --- | --- | --- |
| `users.chosen_name` | `text`, nullable | The name the user picked; null is "use my sign-in name". |
| `users.preferences` | `jsonb`, not null, default `'{}'` | Only the keys the user changed. |
| `clients.last_seen_at` | `timestamptz`, nullable | The last time the client's presence was seen; null is never. |

### The preferences schema (`packages/types/src/preferences.ts`)

- **`PreferencesSchema`** (zod), every key with its default:

  ```ts
  {
    streaming: {
      enabled: boolean;     // default true
      url: string | null;   // default null; http(s), at most 2,048 characters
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

| Route | Body | Answer |
| --- | --- | --- |
| `PATCH /api/v1/users/me` | `{ "displayName": string \| null }` | The user. `null` clears the chosen name. |
| `PATCH /api/v1/users/me/preferences` | a `PreferencesPatchSchema` object | The user. Deep-merged in one `UPDATE`. |
| `GET /api/v1/users/me/clients` | | `{ clients: [{ clientId, registeredAt, lastSeenAt, connected }] }`, newest registration first. |
| `DELETE /api/v1/users/me/clients/:clientId` | | `204`. Unregisters the client and revokes its Redis credentials. |

- **The name:** trimmed; 1 to 64 characters; control characters refused. A bad name answers `400 invalid` with the reason.
- **Preferences:** a bad key or value answers `400 invalid` with its path (for example `streaming.url`).
- **`connected`** is whether the camera service's current presence holds the client.
- **DELETE** uses the desktop route's pair (`clients.unregister`, then `clientCredentials.revoke`). A client that is not the caller's answers `404`.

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
- A `PreferencesLayout` (the pattern of `DataExplorerLayout`) holds the tabs General | Streaming.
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
  - a table from `md`, cards below it: the id's first 8 characters (the full id as a tooltip), the registration date, and "● Connected" or "Last seen <date, time>" ("Never seen" when null);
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
