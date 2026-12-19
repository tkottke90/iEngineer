# Design: overlay and style ownership

**Status:** Implemented 2026-12-16 on `feat/overlay-ownership` (results and deviations at the end).
**Scope:** `apps/server` (a migration, the overlay store, the editor API, sign-in), `packages/types` (the meta types), `apps/frontend` (the Overlays and Styles lists and editors, a share dialog).
**Builds on:** `Docs/Specs/server-overlays-editor.md` (the editor API), `Docs/Specs/stream-control-styles.md` (the style pages, `BundleEditor`), `Docs/Specs/contracts/overlays.md`.
**Followed by:** project 2, public overlay URLs for OBS (a separate spec).

## Intent

Several people sign in to the same server, which is reachable from the internet through a reverse proxy. Every overlay and style gets one owner. The owner can share it with users or OIDC groups as viewers:

- **Owner:** create, edit, delete, change the settings, share.
- **Viewer:** open it read-only, make their own copy, and use it in a stream.

## Non-goals

- `/o/*` serving. It stays public on the server, gated only by the dev Vite auth gate, until project 2 replaces `/o/<slug>` with a URL per grant.
- Several owners, or handing ownership over. The owner is fixed.
- An admin role.
- Sharing with groups the owner is not in.

## 1. Data model

One migration in `migrations/app/` (and the contract):

- `overlays.owner_id`, `overlay_styles.owner_id`:
  - `int`, nullable, FK `users(id) ON DELETE SET NULL`, indexed;
  - null means unowned.
- `overlay_viewers(overlay_id, user_id, group_name)` and `overlay_style_viewers(style_id, user_id, group_name)`:
  - FK to the item `ON DELETE CASCADE`;
  - `user_id` FK `users(id) ON DELETE CASCADE`;
  - `CHECK (num_nonnulls(user_id, group_name) = 1)`;
  - unique per item and user, and per item and group (two partial unique indexes).
- No backfill: existing overlays and styles start unowned.

### Ownership rules

- Create: the signed-in user owns the new item.
- Duplicate ("make a copy"): the copier owns the copy. The copy keeps the style and has no viewers.
- Claiming: at sign-in, after the user row is upserted, the OIDC verify claims every unowned item for that user (`UPDATE … SET owner_id = $1 WHERE owner_id IS NULL` on both tables), then the store reloads. The first person to sign in after the migration gets everything that exists. An overlay seeded later on an empty database goes to the next person who signs in. A claim failure is logged and never fails the sign-in.
- Ownership never moves. Deleting the owner's user row makes the item unowned, and the next sign-in claims it.

### The cache

- `OverlayStore.load()` also reads `owner_id`, the owner's display name and the viewer rows. Each cached overlay and style carries `ownerId`, `ownerName` and `viewers: { userIds: number[]; groups: string[] }`.
- Grant writes go to PostgreSQL first, then update the cache. A database error leaves the cache as it was.
- Permission checks read only the cache.

### Types (`packages/types/src/overlays.ts`)

- `OverlayMeta`, `StyleMeta`, `OverlayListItem` and `StyleListItem` gain:
  - `owner: { id: number; displayName: string } | null`;
  - `access: 'owner' | 'viewer'`, the caller's own role.
- `OverlayMeta` and `StyleMeta` also gain `viewers?: { users: { id: number; displayName: string }[]; groups: string[] }`, sent to the owner only.

## 2. Permissions on the API

### `accessOf`

`entities/overlays/access.ts`:

```ts
accessOf(user: { id: number; groups: string[] }, item: { ownerId: number | null; viewers: { userIds: number[]; groups: string[] } }): 'owner' | 'viewer' | null
```

- `owner` when `ownerId === user.id`.
- `viewer` when the user's id, or any group in their token's `groups` claim, is in `viewers`.
- Otherwise `null`. An unowned item gives `null`.
- Groups come from `req.user.groups` on each request, so leaving an Authentik group removes access on the next request.

### Routes

Every editor route, under both `/api/v1/overlays` and `/api/v1/styles`, resolves the item from the cache and checks access first:

| Route                                                                                                                 | Needs                                                         |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `GET /`                                                                                                               | lists only items the caller owns or views, each with `access` |
| `POST /`                                                                                                              | signed in                                                     |
| `GET /:slug`, `GET /:slug/files`, `POST /:slug/preview`, `POST /:slug/duplicate`                                      | viewer                                                        |
| `PATCH /:slug`, `DELETE /:slug`, `POST /:slug/files`, `PUT`/`PATCH`/`DELETE /:slug/files/*path`, `PUT /:slug/viewers` | owner                                                         |

- No access: `404`, as for a slug that does not exist.
- Viewer access on an owner-only route: `403 { code: 'forbidden' }`.
- Slugs stay global. Create or duplicate with a taken slug still reports it as taken.

### Sharing

`PUT /api/v1/overlays/:slug/viewers` and `PUT /api/v1/styles/:slug/viewers`:

- Body `{ userIds: number[], groups: string[] }`. It replaces the viewer set and returns the updated meta.
- Refused with `400`:
  - an unknown user id;
  - the owner's own id;
  - an added group that is not in the owner's current `groups` claim.

  A group already on the list may stay after the owner leaves it.

### Users

`GET /api/v1/users` (signed in): `{ id, displayName }[]` of every user who has signed in, by name. This is for the share dialog.

### Styles and overlays

- Changing an overlay's `styleSlug` needs viewer access to the new style. Keeping the current style passes without a check.
- The overlay editor's style options are the styles the caller can view, plus the attached one when the caller cannot view it, so the dropdown never blanks.
- Revoking access never detaches a style. The overlay keeps rendering with it.
- Deleting a style in use is still refused (`in_use`). The message names the overlays the caller can see, plus `and N others` for the rest.

### Unconfigured auth

As today, `requireUser` answers 401 on every editor route.

## 3. Pages

### The lists (Overlays, Styles)

- A filter row above the grid: **All | Mine | Shared with me**. All is the default, and the choice is kept in `?show=` (`mine`, `shared`).
- Owner cards gain **Share**, next to Duplicate.
- Viewer cards:
  - show `Shared by <owner>` under the slug;
  - offer **Make a copy** (the duplicate dialog, prefilled `<name> (copy)` and a free `-copy` slug), which opens the copy's editor on success;
  - overlays keep Copy URL;
  - no Delete, no Live toggle.

### The editors, as a viewer

- The side column opens with `Shared by <owner>. You can view it and make your own copy.` and a **Make a copy** button, using the same dialog as the list.
- What is turned off:
  - CodeMirror is read-only: a `readOnly` prop on the code editor sets `EditorState.readOnly` and `EditorView.editable`;
  - no Save and no Share;
  - no `⋯` file menus, New file or Upload;
  - the settings inputs are disabled;
  - the unsaved count never shows.
- What still works:
  - opening files;
  - Preview (Live and Sample);
  - the Fields, Metrics and Utility tabs and the style's assets, as reference only: a click inserts nothing.

### The editors, as the owner

- **Share** sits in the sub-header, beside Save, and opens the share dialog.
- Sharing saves on its own, separately from Save, and never counts as an unsaved change.

### The share dialog

`routes/stream-control/bundle-editor/share-dialog.tsx`, used by both editors and both lists:

- The explanation: `Viewers can open it, make their own copy and use it in OBS. Only you can edit, share or delete it.`
- **People:** a search box over `GET /users`, without you. The people picked show as chips with ×.
- **Groups:** a checkbox for each group in your token (`GET /auth/me`). A shared group you are no longer in shows ticked, marked `(not in your groups)`, and can only be unticked.
- **Save** sends `PUT …/viewers` and closes the dialog. **Cancel** closes it. An error shows inside the dialog.

### Settings: the Style dropdown

A style shared with you reads `<name> · shared by <owner>`.

### Models

- `OverlayList` and `StyleList` carry each item's `owner` and `access` and filter by `show`.
- `BundleEditor` gains `readOnly` (`meta.access === 'viewer'`), which the components read.
- `ShareModel` (`models/share.model.ts`) loads the users, holds the draft and saves it.
- The services gain `setOverlayViewers`, `setStyleViewers` and `listUsers`.

## 4. Testing

### Server (Mocha, tagged)

- `accessOf`:
  - the owner;
  - a viewer by user;
  - a viewer by group;
  - a group missing from the claims;
  - an unowned item;
  - empty claims.
- The store:
  - load reads owners, owner names and viewers;
  - a viewer write updates PostgreSQL, then the cache, and leaves the cache untouched on a database error;
  - create and duplicate set the owner;
  - a claim sets every unowned item and reloads.
- The editor routes, for each route in the table: the owner passes, a viewer passes or gets 403, no access gets 404. `GET /` is filtered and carries `access`.
- `PUT …/viewers`:
  - refuses an unknown user, the owner, and a group the owner is not in;
  - replaces the set;
  - keeps a group the owner has left.
- Style attachment:
  - a new style needs viewer access;
  - an unchanged style passes;
  - the options include the attached style.
- A refused style delete names only the overlays the caller can see, plus `and N others`.
- `GET /users`.
- Sign-in claims unowned items, and a claim failure does not fail the sign-in.
- The migration applies on a disposable database.

### Frontend (Vitest)

- The filter row and `?show=`.
- Viewer cards: Shared by, Make a copy, no Delete or Live.
- Share shows only for owners.
- The share dialog:
  - search;
  - chips;
  - group ticks;
  - a group you have left;
  - Save sends the set;
  - errors.
- The read-only editors:
  - CodeMirror is not editable;
  - no Save or file actions;
  - the settings are disabled;
  - Preview works;
  - Make a copy.
- The Style dropdown's `shared by` labels.
- The existing overlay and style tests pass with `access: 'owner'`.

### Browser (headless Chrome, the harness, disposable database)

The harness signs in as one of two users, A or B, through its bypassed sign-in:

1. A creates an overlay and shares it with B.
2. B sees it under Shared with me, opens it read-only and makes a copy.
3. A removes B, and B no longer sees it.

Screenshots at 1440 and 375 px, with no horizontal overflow.

Gates: the server's typecheck and tests; `packages/types` build; the frontend's typecheck, tests and build; the root lint.

## 5. Rollout

Branch `feat/overlay-ownership`, one commit per step, each green:

1. The migration and contract; the store's owners, viewers and claim.
2. `accessOf`, the route checks, `PUT …/viewers` and `GET /users`.
3. The types and services.
4. The lists: the filter, viewer cards and Share.
5. The read-only editors.
6. The share dialog.
7. Docs:
   - this spec's status and results;
   - the editor API in `contracts/overlays.md`;
   - `Docs/plans/remove-editor-auth-design.md` marked superseded;
   - the overlays section of `AGENTS.md`, which still calls the editor unauthenticated.

## Results

The browser check ran on the overlay editor's harness: the server's own overlay, style, users and metrics routes over a disposable database (migrated, then dropped), with sign-in replaced by a cookie naming user A (Ana Harness, groups `crew`, `pit`) or B (Ben Harness, group `crew`), Vite dev proxied to it, and headless Chrome at 1440 px. At startup A claimed the seeded `driver-tag`, the first sign-in after the migration. A style `Team colours` was created for A through the API.

1. As A, Overlays showed `All | Mine | Shared with me` (All pressed) and Driver tag with `Copy URL, Duplicate, Share, Delete`. Share opened `Share Driver tag` with the groups `crew` and `pit`, both unticked. Typing `be` offered Ben Harness, who became a chip. Save closed the dialog.
2. As B, Overlays showed Driver tag with only `Copy URL, Make a copy` and `Shared by Ana Harness`. Shared with me set `?show=shared` and kept it.
3. As B, the editor showed `Shared by Ana Harness. You can view it and make your own copy.` with Make a copy, and no Share or Save. CodeMirror was `aria-readonly`, and typing changed nothing (no unsaved count). There was no New file, Upload or file action, the settings fieldset was disabled, and Preview rendered (Sample).
4. As B, Make a copy offered `driver-tag-copy` and opened it editable, with Copy URL, Share and Save. Mine listed it as B's.
5. As A, the dialog showed Ben Harness as a chip. A removed him and ticked `crew`: B still saw Driver tag, through the group. A unticked `crew`: B's list dropped it, and its editor read `No overlay called driver-tag.`
6. As A, Styles: shared Team colours with B. B's Styles card read `Shared by Ana Harness` with only Make a copy. In B's copy's Settings the Style dropdown read `No style | Team colours · shared by Ana Harness`. The style editor showed the note, with no Save or Share.
7. Every page was 1440 px wide at 1440 and 375 px wide at 375 (the viewer's style editor, the Shared with me list, the share dialog). There were no page errors. Screenshots: the share dialog (1440, 375), the viewer's list (1440, 375), the viewer's editor and style editor (1440).

The check found one layout fix: the dialog's explanation sat on the People label, and it now has space below it.

Tests:

- **Server:** 2296 (2165 before), 131 new:
  - `accessOf` 7;
  - the store's owners, viewers, claim and refused-delete message;
  - the payload builders;
  - every editor route as owner, viewer and no access;
  - `PUT /viewers`;
  - `/users`;
  - the sign-in hook;
  - `claimFor`.
- **Integration** (`test/integration/overlays.test.ts`): 4 new, on a disposable database:
  - owners and viewers round-trip;
  - the one-principal check;
  - deleting a user unowns its overlays and drops its viewer rows;
  - claim takes only unowned items.

  The persistence integration test's `'77' to equal 77` failure is unrelated: it fails the same way on the commit before this work.

- **Frontend:** 1045 (971 before), 74 new:
  - services and the user model;
  - `readOnly` and `share` on the editor model;
  - `ShareModel` 15;
  - `shown` / `parseShow`;
  - the share dialog 12;
  - the list pages' filter and cards;
  - the read-only editors;
  - CodeMirror read-only 3.

## Deviations

- **CodeMirror read-only.** It uses `EditorState.readOnly` and `aria-readonly`, without `EditorView.editable(false)`, so a viewer keeps the cursor and can select and copy text.
- **Attaching a style.** Attaching one the caller cannot view answers `400 invalid` ("does not exist"), the store's answer for a missing style, rather than a `404`.
- **Overlay router access check.** It runs as `can(kind, level)` middleware on each `:slug` route.
- **Server-side types.** The server caches `OverlayRecord` / `StyleRecord` (the stored settings). `OverlayMeta` / `StyleMeta` are the record plus the caller's ownership.
- **Share dialog.** It offers no matches until something is typed, and at most 8.
- **Make a copy.** On a list card it reuses the duplicate dialog, titled `Copy <name>`. In an editor it is a `CopyDialog` built on the same `BundleDialog`.
- **AGENTS.md.** `apps/server/AGENTS.md` (Overlays) gained the ownership rules. The root `AGENTS.md` line that calls the editor unauthenticated describes the old hub (`apps/hub-server`), which is unchanged, so it stays.
