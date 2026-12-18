# Preferences Notes

The Preferences page is where a signed-in user manages their account and the settings that follow them between browsers.

| Priority | Done | Description | Spec | Date |
| --- | --- | --- | --- | --- |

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

Some of these are preferences (Auto, the filters, the stream URL). Others are layout state that belongs in the browser (tabs, open groups, recent groups).

### Settings kept on the server

- **Fuel per lap and stop fill,** per car and track, shared by every browser (`/api/v1/fuel-settings/current`, `Docs/Specs/pit-plan-fuel-estimate.md`). Set in the pit plan.
- **Registered desktop clients** (`clients`, `/api/v1/clients/:clientId`). Desktop sign-in registers a client and the client can unregister itself. The web app has no list of a user's clients and no way to remove one.
- **The iRacing link** (`users.iracing_id` and the pending fields), managed from the user menu.

### Waiting on this page

- `Docs/Specs/race-control-driver-view.md`: "The Auto opt-in lives in the browser until a Preferences page exists."
- `data-explorer.notes.md`, User-Session Binding: an optional web form for entering a client's id, for a client that isn't signed in.

## Candidate contents

Not yet prioritised:

- **Account:** the iRacing link with its pending state, in full rather than in the menu.
- **Desktop clients:** the user's registered clients (name, last seen) with Remove, and perhaps adding one by id.
- **Race Control:** the Auto opt-in and the spotter's default filters, kept on the server per user.
- **Camera and stream:** the stream URL and the default target client.
- **Pit and fuel:** the stored pit loss per track, which today stays in one browser while the fuel settings are shared.

## Open questions

- **Which settings move to the server,** and which stay per browser (a stream URL may differ between the race PC and a phone)?
- **Storage:** one JSON column on `users` with a validated schema, or a `user_preferences` table keyed by name?
- **Migration:** read an existing `localStorage` value once and save it to the account, or start fresh?
- **Per-device overrides:** does a browser value win over the account's, for settings both can hold?
