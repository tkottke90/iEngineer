# Design: public overlay URLs for OBS

**Status:** Implemented 2026-12-16 on `feat/overlay-public-urls` (results and deviations at the end).
**Scope:** `apps/server` (a migration, users, the overlay store, `/o/*` serving, the editor API), `packages/types`, `apps/frontend` (routes, Copy URL, Reset URL, file and asset URLs).
**Builds on:** `Docs/Specs/overlay-ownership.md` (owners, viewers, `accessOf`), `Docs/Specs/contracts/overlays.md`, `Docs/Specs/stream-control-style-assets.md`.

## Intent

The server is reachable from the internet. Today `/o/<slug>/` serves any overlay to anyone, and slugs are global, so two users cannot both have a `driver-tag`. In OBS, which can only make plain GET requests and holds no session:

- an overlay's URL names its owner;
- it carries a key belonging to one user's access to that overlay.

The key works without signing in. It stops working when access ends or the user resets it.

## Non-goals

- Signed or encrypted URLs. A URL is a bearer secret whichever way it is built. What limits a leak here is the scope (one user, one overlay) and revoking it (Reset URL, unsharing).
- Expiring URLs, rate limiting, or a log of URL use.
- Redirecting old `/o/<slug>/` URLs: they hold no key.

## 1. Data

One migration:

### `users.public_id`

- `text`, unique, not null.
- The first 16 hex characters of SHA-256(`sub`).
- The migration backfills existing users in SQL: `substr(encode(sha256(sub::bytea), 'hex'), 1, 16)`. `UserDao.findOrCreateBySub` computes the same value for a new user (`publicIdOf(sub)`).
- Never updated. It names a user in URLs without publishing their `sub`.

### `users.groups`

- `text[]`, not null, default `{}`.
- A snapshot of the user's OIDC groups, used only to check OBS URLs: a URL request carries no token.
- Written at each OIDC sign-in.
- Rewritten by the cookie strategy when a request's claims differ from what is stored.

### Slugs unique per owner

- `overlays_slug_key` and `overlay_styles_slug_key` are dropped.
- They are replaced by `unique (owner_id, slug)` on both tables.
- Claiming at sign-in gives an unowned item a free `-2`, `-3` … suffix when its slug clashes with one the user already owns.

### `overlay_keys`

- Columns:
  - `id`;
  - `overlay_id` (FK, cascade);
  - `user_id` (FK `users`, cascade);
  - `key text` (unique);
  - `created_at`.
- `unique (overlay_id, user_id)`: one live key per user per overlay.
- A key is 128 random bits as 22 base64url characters.
- The key itself is stored, so Copy URL works any time. A database or backup leak exposes the URLs, which give read-only access to overlays and race data. Reset URL revokes. Anyone with database access can already read every overlay.

### Paths

- An overlay or style is named by its path, `<public_id>/<slug>`.
- The store's maps are keyed by path.
- An overlay's style reference is `stylePath` (a path or null) in place of `styleSlug`, since an overlay may attach a style shared by someone else.

### The cache

`OverlayStore.load()` also reads:

- the keys, as `key → { overlayId, userId }`;
- each owner's, viewer's and key holder's `public_id` and `groups`.

Key writes go to PostgreSQL first, then to the cache. A user's `groups` are updated in the cache when the snapshot is rewritten.

## 2. Serving (`/o/*`)

| URL                                                | Serves                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `/o/<public_id>/<slug>/<key>/`                     | the page; without the trailing slash, a redirect to it                                                                               |
| `…/<key>/_template.js`, `…/<key>/_version`         | as today                                                                                                                             |
| `…/<key>/_data`                                    | the data feed; `?source=sample` for sample data                                                                                      |
| `…/<key>/_style/<path>`                            | the attached style's files; the injected stylesheet is `_style/style.css`                                                            |
| `…/<key>/<path>`                                   | the overlay's files                                                                                                                  |
| `/o/_runtime.js`, `/o/_filters.js`, `/o/_vendor/*` | public: generic code, no data                                                                                                        |
| `/o/_preview/<id>/…`, `/o/_preview/<id>/_data`     | editor previews, unchanged apart from `_data`: the random id, made by a signed-in editor and valid for 10 minutes, is the capability |

Removed: `/o/<slug>/…`, `/o/_data`, `/o/_styles/…`.

### The check

Every keyed request is checked in memory, without PostgreSQL:

1. Resolve the overlay at `<public_id>/<slug>`.
2. Find the key.
3. Confirm the key belongs to that overlay.
4. Confirm the key's user still has access (`accessOf` with the user's id and their `groups` snapshot): the owner, a viewer by user, or a member of a viewer group.

Any failure is the same `404` page as a missing overlay ("Overlay not found"), whichever step failed.

### Revocation

- Unsharing takes effect on the viewer's next request. The key row stays, so sharing again brings back the same URL.
- Deleting the overlay deletes its keys.
- Leaving an Authentik group takes effect at the user's next sign-in, or sooner if the owner unshares the group.

### Hardening

- Overlay pages send `Referrer-Policy: no-referrer`, so a template's external resources never receive the key.
- `/o/*` logs no request path, and error pages never echo the key.

### The runtime

The page's `<script>` carries:

- `base` = `/o/<public_id>/<slug>/<key>/`;
- `data` = `${base}_data` (with `?source=sample` when sampling).

Relative references in a template (`logo.png`, `_style/logo.svg`) inherit the key.

## 3. The editor API

Routes take the owner:

- `/api/v1/overlays/<public_id>/<slug>/…` and `/api/v1/styles/<public_id>/<slug>/…`, with every route the ownership spec lists.
- `GET /` and `POST /` are unchanged.
- Create and duplicate check the slug among the caller's own items only (`409 exists`).

Access is as in the ownership spec (viewer, owner, else `404`), plus these new routes:

| Route                                                       | Needs  | Answer                                                                                                     |
| ----------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------- |
| `PUT …/<public_id>/<slug>/url` (overlays)                   | viewer | `{ path: "/o/<public_id>/<slug>/<key>/" }`; creates the caller's key on the first call, the same key after |
| `POST …/<public_id>/<slug>/url/reset` (overlays)            | viewer | the same shape with a new key; the old one stops working                                                   |
| `GET …/<public_id>/<slug>/raw/<path>` (overlays and styles) | viewer | the saved file's bytes, with its content type, for the editor's own views                                  |

### Payloads

- `Owner` gains `publicId`.
- Metas and list items gain `path` (`<public_id>/<slug>`).
- `styleSlug` becomes `stylePath`:
  - on `OverlayRecord` and `OverlayMeta`;
  - in `PATCH { stylePath }`;
  - on `OverlayListItem` (and `styleName`);
  - in style options, which become `{ path, name, owner, access }`.
- A style list item's `usedBy` and a style's preview targets carry `path` in place of `slug`.

## 4. Pages

### Copy URL

On the editor's sub-header and on every overlay card:

- The URL shows with the key masked: `…/o/<public_id>/driver-tag/••••••/`. The app may be on screen during a stream.
- Pressing it calls `PUT …/url` and copies `location.origin + path`, the full URL.
- It reads Copied, or `Copy failed. The URL is <url>`.
- No key exists until someone presses Copy URL: opening an editor or a list makes none.

### Reset URL

- In the editor's sub-header, after Copy URL, for the owner and viewers alike. Its title reads `Your URL for OBS. Resetting it stops the OBS sources that use it.` (Moved from Settings after the first release.)
- The button asks `Reset the URL? OBS sources using the current URL stop showing the overlay. Copy the new one into OBS.` (Reset / Cancel), then calls `POST …/url/reset`.
- On success the button reads `URL reset` for 2 s, titled `New URL ready. Copy it into OBS.`; on failure the dialog stays open with the error.

### Routes

- `/stream-control/overlays/:owner/:slug` and `/stream-control/styles/:owner/:slug`.
- Card links, Used by, a style's overlays, Make a copy, and the editor's back-and-forth all use paths.

### Files and assets

- `BundleKind.fileUrl` points at the `/raw/` route, for the image and font views, the style's picture preview, and the overlay editor's Style assets.
- `styleAssetSnippet` gives relative URLs from the target file's folder:
  - `_style/logo.svg` from `index.njk`;
  - `../_style/logo.svg` from `css/extra.css`.

## 5. Testing

### Server (Mocha, tagged)

- `publicIdOf(sub)`.
- The groups snapshot:
  - written at OIDC sign-in;
  - rewritten by the cookie strategy only when the claims differ;
  - the store's cache follows.
- The store:
  - load by path;
  - per-owner slugs (create, duplicate, rename);
  - claim with a suffix on a clash;
  - `stylePath`;
  - keys: get-or-create, reset, the cache, deleting an overlay.
- `/o` routes:
  - an owner's key and a viewer's key (by user, by group snapshot) serve the page, `_data`, `_style/…`, files, `_template.js` and `_version`;
  - the same 404 for a key of another overlay, an unshared viewer, a group the user left, an unknown key, an unknown path;
  - the runtime JS is public;
  - `Referrer-Policy: no-referrer`;
  - the runtime's `base` and `data`;
  - previews and `_preview/<id>/_data`;
  - the old routes are gone.
- The editor API:
  - the owner segment on every route;
  - `PUT /url` idempotent;
  - `POST /url/reset`;
  - `/raw/` for overlays and styles;
  - `stylePath` (attach needs access);
  - slug clashes per owner.
- Integration (disposable database):
  - the backfilled `public_id` equals `publicIdOf(sub)`;
  - `unique (owner_id, slug)`;
  - keys cascade with their overlay and user.

### Frontend (Vitest)

- Copy URL:
  - masked text;
  - the key is requested only on press;
  - Copied and failed.
- Reset URL: the confirm and the new-URL note.
- Routes and links by path.
- `fileUrl` through `/raw/`.
- Relative `styleAssetSnippet`, nested target included.
- The existing suites on the new paths.

### Browser (headless Chrome, the harness, two users, disposable database)

1. A copies their URL for `driver-tag`. It renders in a fresh profile with no cookie, with data, the style and its assets loaded.
2. B's URL for it works while shared and is a 404 after unsharing.
3. A resets: the old URL is a 404, the new one works.
4. A and B each own a `driver-tag`.

Screenshots at 1440 and 375 px.

Gates:

- server typecheck and tests;
- `packages/types` build;
- frontend typecheck, tests and build;
- root lint;
- the integration test on a disposable database.

## 6. Rollout

Existing OBS sources stop working when this ships: each user copies their URL again. The release notes say so.

Branch `feat/overlay-public-urls`, one commit per step, each green:

1. Migration and contract: `public_id`, `groups`, `overlay_keys`, per-owner slugs; `publicIdOf` and the groups snapshot at sign-in.
2. The store: paths, per-owner slugs, `stylePath`, keys, claim suffixes.
3. Keyed `/o` serving.
4. The editor API: owner paths, `/url`, `/raw/`, `stylePath`; the types.
5. The frontend: routes, links, `/raw/` file URLs.
6. Copy URL (masked, on press), Reset URL, relative style assets.
7. Docs:
   - this spec's status and results;
   - `contracts/overlays.md` (URLs, the feed, styles, the API);
   - `apps/server/AGENTS.md`.

## Results

The browser check ran on the overlay harness. It mounts the server's own overlay, style, users and metrics routes over a disposable database (migrated, then dropped), with sign-in replaced by a cookie naming user A (groups `crew`, `pit`) or B (group `crew`). Vite dev was proxied to it, with headless Chrome. A claimed the seeded `driver-tag` at startup. Through the API: A made the style `Team colours` (a 60 px `logo.svg` and `style.css` setting `--team-colour: rgb(255, 0, 0)`) and attached it.

1. **A's editor:**
   - The card link and the editor route were `/stream-control/overlays/863c310f2b12e9db/driver-tag`.
   - The sub-header read `…/o/863c310f2b12e9db/driver-tag/••••••/`, and no `/url` request was made until Copy URL was pressed (0 before, 1 after; the button read Copied).
   - The Style list offered `logo.svg` as `<img src="_style/logo.svg" alt="logo">`. A click inserted it and Save read Saved.
   - Settings held the OBS URL block with Reset URL.
2. **A cookie-less browser context** (no cookies at all) opened the copied URL with `?source=sample`:
   - The page answered 200, and so did `_style/style.css`, `_template.js`, `_style/logo.svg` and the polled `_data`.
   - The logo loaded (`complete`, 60 px wide) and `--team-colour` was `rgb(255, 0, 0)`.
   - No page errors. The one 404 was the seed template's optional `wsu.style.css`, which the harness does not provide.
3. **Sharing with B:**
   - Shared with B, B got their own key (different from A's), and B's URL answered 200.
   - Shared with group `crew` instead, it still answered 200, `_data` and `_style/` too.
   - Unshared, B's URL, `_data` and `_style/` answered 404 with `Overlay not found`, while A's URL still answered 200. B's `PUT /url` answered 404.
4. **Reset URL:** in A's Settings it asked `Reset the URL?` (`OBS sources using the current URL stop showing the overlay.`), then read `New URL ready. Copy it into OBS.` The old URL answered 404 and the new one 200.
5. **Removed routes and bad URLs:**
   - `/o/driver-tag/`, `/o/_data` and `/o/_styles/team-colours/logo.svg` answered 404.
   - A wrong key, or A's key under another owner's id, answered 404.
   - Pages carried `Referrer-Policy: no-referrer`.
6. **Per-owner slugs:** B created their own `driver-tag` at `03f1002dd2e73c8b/driver-tag`. A second `driver-tag` for A answered 409.
7. **Layout:** at 1440 and at 375 px the page was exactly the viewport's width. Screenshots: A's editor (1440), the cookie-less overlay, the Reset confirm (1440), Settings with Reset URL (375), the list (375).

Without `?source=sample` the harness answered 500: it passes the overlay service no telemetry, so the live context cannot be built. The server builds it from its pipeline.

The migration was also checked on a database that already had users before it ran. Each `public_id` matched `publicIdOf(sub)`, a non-ASCII `sub` included, and the same slug was allowed under two owners and refused twice for one.

**Tests:**

- Server: 2360, up from 2296, which is 64 new:
  - `publicIdOf`;
  - the groups snapshot;
  - the store's paths, per-owner slugs, claim suffixes, keys, `serve` and `noteUser`;
  - keyed `/o` routes;
  - `/url`, `/raw/` and `/_data`;
  - the cookie strategy's user hook.
- Integration: 3 new (per-owner slugs; key cascade; a key across reloads and its reset), the rest moved to paths. The persistence test's `'77'` failure fails the same way on the commit before this work.
- Frontend: 1057, up from 1045. Most suites were rewritten for paths, with new tests for:
  - the masked Copy URL, with no request until pressed;
  - Reset URL;
  - raw file URLs;
  - two-segment paths;
  - relative style snippets.

## Deviations

- **Steps 2 to 6 landed in one commit.** The path change reaches the shared types, the store, both routers and the frontend at once, so no smaller commit would typecheck.
- **The editor's data feed moved** to `GET /api/v1/overlays/_data` (signed in), because `/o/_data` is gone. `_` never starts a public id.
- **Relative style URLs:** only a stylesheet gets `../` per folder. A template renders into the page, and a script resolves URLs against the page, so both use `_style/<asset>` from any folder.
- **The migration** adds `public_id` nullable, fills it with one SQL operation, then requires it. The planner's `addRequiredColumnToEmptyTable` fails on a table with users.
- **Unowned items** sit in the store under `_<id>/<slug>`, a path no route can reach, until they are claimed.
- **The cookie strategy** passes each request's user to the overlay cache (`noteUser`), which keeps only a change. The database snapshot is written only when the groups differ.
- **A failed Copy URL** in the sub-header puts the reason (or the URL to copy by hand) in the button's tooltip. On a card it shows under the card.
