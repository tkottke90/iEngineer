# Preferences Notes

The Preferences page is where a signed-in user manages their account and the settings that follow them between browsers.

| Priority | Done | Description | Spec | Date |
| --- | --- | --- | --- | --- |
| 1 | [ ] | Preferences - The Page and General (display name, iRacing account, clients) | | |
| 2 | [ ] | Preferences - Streaming (turning streaming features off, the preferred stream URL) | | |

## Goal

A dedicated page for the user's own settings, kept on their account so every browser they sign in to gets the same ones.

## Decisions

### The page

- **Reached from the avatar menu.** The menu's Preferences item opens `/preferences`; it stays out of the header nav, the launcher and the phone tab bar.
- **Sub-sections by kind of setting.** The page starts with two: **General** and **Streaming**. More can be added later (see "Later sections").

### General

- **Display name.** The user can change the name others see (sharing dialogs, owner names on overlays and styles, the user menu).
  - Today the name comes from the sign-in token on every request (`toUserDTO`, `apps/server/src/dto/users.dto.ts`): the `name` claim, else `preferred_username`. The stored `users.displayName` is used only when the token carries neither.
  - A chosen name must therefore win over the claims, and the user needs a way back to the name from their sign-in.
- **The linked iRacing account:**
  - view the linked iRacing ID (and the driver name seen with it);
  - clear it (`DELETE /api/v1/users/me/iracing`, which already exists; the user menu offers it today).
- **The user's clients.** All desktop clients registered to the user, with whether each is connected now.
  - Today `clients` holds only the id, the user and `registered_at`, and the web app has no list of them. "Connected" can come from the camera presence each client already publishes (`Docs/Specs/contracts/camera.md`).

### Streaming

- **Turning streaming features off.** One switch that hides the streaming features for users who don't stream:
  - the Stream Control section (header nav, launcher and phone tab bar);
  - Race Control's camera drawer.
- **The preferred stream URL.** The URL that the video players show: the camera drawer's preview (Race Control) and the Stream Control overview (`components/camera/hls-player.tsx` through `use-camera-control.ts`). Today it is set in the drawer and kept per browser (`iengineer.camera.stream-url`); it moves to the user's preferences.

## Current behavior

- **The route is a placeholder.** The user menu links to `/preferences` (`apps/frontend/src/components/layout/user-menu.tsx`), and `app.tsx` renders the not-found page there. Preferences is not a section: it is reached from the user menu only (`Docs/Specs/frontend-home-layout.md`).
- **The account lives in the user menu.** It shows the name, email and iRacing ID. The link itself comes from the desktop client's sightings; accepting or dismissing a pending ID and unlinking go through `/api/v1/users/me/iracing` (`components/layout/iracing-account.tsx`).

### Settings kept per browser

Each lives in `localStorage` under an `iengineer.` key, so it is lost in a new browser and not shared with the user's other devices.

| Setting | Key | Where |
| --- | --- | --- |
| Race Control's Auto opt-in | `iengineer.race-control.auto` | `routes/race-control/race-control.tsx` |
| The spotter's event filters | `iengineer.race-control.event-filters` | `routes/race-control/spotter-view.tsx` |
| Pit loss per track (measured and manual) | `iengineer.pit-loss.<track>` | `routes/race-control/pit-plan.utils.ts` |
| The camera's stream URL | `iengineer.camera.stream-url` | `components/camera/camera.utils.ts` |
| The camera's target client | `iengineer.camera.client` | `components/camera/camera.utils.ts` |
| Recent camera groups | `iengineer.camera.recent-groups` | `components/camera/camera.utils.ts` |
| The overlay editor's view and source | `iengineer.overlayEditor.view`, `.source` | `routes/stream-control/overlay-editor/editor-panel.tsx` |
| The overlay editor's side tab and open groups | `iengineer.overlayEditor.sideTab`, `.utilityGroups` | `overlay-editor/side-tabs.tsx`, `utility-panel.tsx` |
| Race Control's Insights drawer: pinned tabs and the open one | `iengineer.race-control.insights` | `models/insights.model.ts` |

Some of these are preferences (Auto, the filters, the stream URL). Others are layout state that belongs in the browser (tabs, open groups, recent groups).

### Settings kept on the server

- **Fuel per lap and stop fill,** per car and track, shared by every browser (`/api/v1/fuel-settings/current`, `Docs/Specs/pit-plan-fuel-estimate.md`). Set in the pit plan.
- **Registered desktop clients** (`clients`, `/api/v1/clients/:clientId`). Desktop sign-in registers a client and the client can unregister itself.
- **The iRacing link** (`users.iracing_id` and the pending fields), managed from the user menu.

### Waiting on this page

- `Docs/Specs/race-control-driver-view.md`: "The Auto opt-in lives in the browser until a Preferences page exists."
- `data-explorer.notes.md`, User-Session Binding: an optional web form for entering a client's id, for a client that isn't signed in.

## Later sections

Not yet prioritised:

- **Race Control:** the Auto opt-in, the spotter's default filters and the Insights drawer's pinned tabs, kept on the account.
- **Pit and fuel:** the stored pit loss per track, which today stays in one browser while the fuel settings are shared.
- **Clients, further:** removing a client, naming one, adding one by id.

## Open questions

- **Storage:** one JSON column on `users` with a validated schema, or a `user_preferences` table keyed by name?
- **The display name:** a separate "chosen name" column beside the stored claim name, so clearing it falls back to the sign-in name? Must it be unique?
- **Clearing the iRacing ID:** does it also remove the session bindings made by iRacing ID (`user_sessions.source = 'iracing_id'`), or only stop new ones?
- **Clients:** is a client "connected" by camera presence (only while the app runs with Redis), or by telemetry seen recently? What label does a client show, given it has no name?
- **Streaming off:** are Stream Control's routes and overlay URLs still reachable when hidden, or only out of the menus? Does it hide the camera controls or only the stream preview in the drawer?
- **The stream URL:** does a value already in a browser's `localStorage` move to the account once, or start fresh? Can a browser still override it (the race PC and a phone may reach the stream by different URLs)?
