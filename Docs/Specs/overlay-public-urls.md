# Design: public overlay URLs for OBS

**Status:** Approved 2026-12-16, not implemented.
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

| URL | Serves |
| --- | --- |
| `/o/<public_id>/<slug>/<key>/` | the page; without the trailing slash, a redirect to it |
| `…/<key>/_template.js`, `…/<key>/_version` | as today |
| `…/<key>/_data` | the data feed; `?source=sample` for sample data |
| `…/<key>/_style/<path>` | the attached style's files; the injected stylesheet is `_style/style.css` |
| `…/<key>/<path>` | the overlay's files |
| `/o/_runtime.js`, `/o/_filters.js`, `/o/_vendor/*` | public: generic code, no data |
| `/o/_preview/<id>/…`, `/o/_preview/<id>/_data` | editor previews, unchanged apart from `_data`: the random id, made by a signed-in editor and valid for 10 minutes, is the capability |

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

| Route | Needs | Answer |
| --- | --- | --- |
| `PUT …/<public_id>/<slug>/url` (overlays) | viewer | `{ path: "/o/<public_id>/<slug>/<key>/" }`; creates the caller's key on the first call, the same key after |
| `POST …/<public_id>/<slug>/url/reset` (overlays) | viewer | the same shape with a new key; the old one stops working |
| `GET …/<public_id>/<slug>/raw/<path>` (overlays and styles) | viewer | the saved file's bytes, with its content type, for the editor's own views |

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

- In the editor's Settings, below the fieldset, so a viewer has it too, an OBS URL block: `Your URL for OBS. Resetting it stops the OBS sources that use it.` and a Reset URL button.
- The button asks `Reset the URL? OBS sources using the current URL stop showing the overlay.` (Reset / Cancel), then calls `POST …/url/reset`.
- On success: `New URL ready. Copy it into OBS.` On failure: the error.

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
