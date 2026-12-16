# Spec: Shared Overlay Styles

**Status:** Implemented (2026-12-09)
**Owner:** hub (`apps/hub-server`)
**Extends:** `Docs/Specs/overlays.md`. Contract: `Docs/Specs/contracts/overlays.md`.

## 1. Summary

Each overlay is a self-contained bundle of files. Overlays that share a look need the same CSS, fonts and images uploaded to every one of them, and kept in sync by hand.

A **style** is a named bundle of CSS and the assets it references. An overlay can have one style attached. The hub serves the style once and injects a `<link>` to it into every overlay that uses it. Styles are managed on their own page, `/styles`.

## 2. Goals

1. Create, edit, duplicate and delete styles in the hub UI, with the same file editor as overlays.
2. Attach at most one style to an overlay, or none, from the overlay's settings.
3. Inject the attached style into the rendered overlay without template changes. The overlay's own CSS still overrides it.
4. Saving a style reloads every live overlay that uses it, as saving an overlay file does today.
5. Preview unsaved style edits against any overlay.

## 3. Non-goals (v1)

- More than one style per overlay.
- Opting out of injection, or referencing the style from templates (no `{{ style }}` variable).
- Nunjucks partials or JavaScript in styles. Sharing partials between overlays stays a non-goal.
- Moving an existing overlay's CSS into a style.
- Import, export, and revision history.

## 4. Concepts

| Term                 | Meaning                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Style**            | A named, slugged bundle of CSS and assets. Slugs have their own namespace, separate from overlay slugs.                                          |
| **Entry stylesheet** | `style.css` in the style. It is the only file injected. It is required and cannot be renamed or deleted. Other CSS files load through `@import`. |
| **Style file**       | `css`, `svg`, `png`, `jpg`/`jpeg`, `gif`, `webp` or `woff2`. Templates, JS, HTML, JSON and text files are rejected.                              |
| **Attached style**   | The style an overlay uses (`overlays.style_id`), or none.                                                                                        |

## 5. Storage

Migration `008_overlay_styles.sql`:

```sql
CREATE TABLE IF NOT EXISTS overlay_styles (
  id          BIGSERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS overlay_style_files (
  style_id      BIGINT NOT NULL REFERENCES overlay_styles(id) ON DELETE CASCADE,
  path          TEXT NOT NULL CHECK (path ~ '^[A-Za-z0-9-][A-Za-z0-9._-]*(/[A-Za-z0-9-][A-Za-z0-9._-]*)*$'),
  content       BYTEA NOT NULL,
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  etag          TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (style_id, path)
);

ALTER TABLE overlays
  ADD COLUMN IF NOT EXISTS style_id BIGINT REFERENCES overlay_styles(id) ON DELETE RESTRICT;
```

**Limits:**

- 1 MB per text file and 5 MB per binary file, the same as overlays;
- 25 MB and 200 files per style;
- 50 styles.

Binary files get the same magic-byte check as overlay files.

**Saves** overwrite. They use the same etag lost-update guard as overlay files.

**Deleting a style in use** fails with a new `in_use` error that names the overlays using it. The store checks its cache first. The foreign key's `RESTRICT` covers a race: Postgres error `23503` maps to `in_use` as well.

### Store

`OverlayStore` owns styles as well as overlays. It needs both for the in-use check and for computing an overlay's `rev`.

**Cache.** `load()` reads styles and their files along with overlays. Serving reads only the cache.

**Writes.**

- Writes go to PostgreSQL first, then update the cache.
- While PostgreSQL is down, reads keep working and writes fail with `unavailable`.
- New methods: `createStyle`, `duplicateStyle`, `updateStyle` (name, slug), `deleteStyle`, `saveStyleFile`, `renameStyleFile` and `deleteStyleFile`.
- `createStyle` starts the style with a minimal `style.css`.

**Overlay changes.**

- `OverlayMeta` gains `styleSlug: string | null`. The cache maps `style_id` to the slug, so renaming a style doesn't break the overlays attached to it.
- `updateSettings` accepts `styleSlug` (a slug, or `null` to detach). An unknown slug is `invalid`.
- `duplicate` copies the style link.

**Shared write code.** The file-row code (`insertFile`, `tx`, `query`, size totals, `dbError`) moves to `overlays/file-rows.ts`. It is parametrized by table and owner column, and overlays and styles both use it. `validateFile` takes the allowed kinds, so styles can pass their narrower set.

## 6. Serving

### Style files

`GET /o/_styles/<slug>/<path>` serves a style file. It behaves like overlay files:

- `Content-Type` from the extension;
- `ETag` and `Cache-Control: no-cache`;
- `304` on a matching `If-None-Match`;
- the overlay CSP and `Access-Control-Allow-Origin: *`.

An unknown style or file returns `404`. `_styles` cannot match `SLUG_RE`, so the route never collides with an overlay. Relative `url()`s in `style.css` resolve inside the style, for example `url(./fonts/x.woff2)` → `/o/_styles/<slug>/fonts/x.woff2`.

### Injection

`ServedOverlay` gains `styleHref: string | null`. For a stored overlay with a style, it is `/o/_styles/<slug>/style.css?v=<style rev>`. The `?v=` parameter stops a reloaded page from reusing a cached stylesheet.

`renderOverlayPage` passes it to the renderer. `injectStyle(html, href)` in `render.ts` inserts the following tag:

```html
<link rel="stylesheet" href="…" data-iengineer-style />
```

It goes at the first place that applies:

1. right after the opening `<head…>` tag;
2. if there is no `<head>`, right after `<html…>`;
3. if there is neither, right after the doctype;
4. otherwise, at the start of the document.

It never goes before a doctype, because that would switch the page to quirks mode.

**Behaviour:**

- **Cascade.** The link comes before the overlay's own `<link>` and `<style>` tags, so the overlay can override the shared style.
- **Live and non-live overlays.** Injection applies to both and doesn't depend on the runtime.
- **Live updates.** The runtime morphs `<body>` only, so the injected link persists across updates.
- **Missing style.** If the cache can't resolve an overlay's style, which shouldn't happen given the foreign key, the overlay renders without the link and the hub logs a warning.

### Live reload

`bundleRev` also hashes the attached style's slug and every style file's path and etag. This means `rev` changes for every overlay using a style when:

- any file in that style is saved, renamed or deleted;
- the style is attached or detached.

Within 5 s, the runtime's `_version` poll reloads those pages. Non-live overlays pick up the change when the browser source reloads.

## 7. Editor UI

### Shared file editor

The generic part of `pages/overlays/edit.tsx` moves to `overlays/ui/file-editor.tsx`:

- the file list and dirty markers;
- CodeMirror;
- the split divider;
- drafts, and save with the etag conflict prompt;
- new file, rename, delete and upload;
- the debounced preview request.

The page supplies:

- the entry file, which is pinned first and can't be renamed or deleted;
- its actions;
- the upload URL;
- the file URL for image previews;
- its side-panel tabs.

The overlay editor keeps its Preview, Fields and Settings tabs.

> In the replacement app (`apps/frontend`), these pages are Stream Control's Styles list and style editor (`/stream-control/styles`, `/stream-control/styles/<slug>`): see `Docs/Specs/stream-control-styles.md`. Their preview shows a style's images and SVG files, not the style on an overlay.

### `/styles` (list)

A top-level route. `/overlays/styles` would clash with an overlay slugged `styles`.

**Columns:**

- name and slug;
- the overlays using the style, each linked;
- total size;
- last update.

**Actions:**

- **Create:** a name suggests a slug.
- **Duplicate.**
- **Delete:** an `in_use` refusal is shown with the overlay names.

The Overlays list links to Styles, and shows each overlay's style.

### `/styles/<slug>` (editor)

**Files.** The shared file editor with `style.css` as the entry file. New file and Upload accept only style file types. Uploads go to `POST /api/styles/<slug>/files`, which mirrors the overlay upload endpoint (unauthenticated, LAN-only, like the rest of the editor).

**Preview tab.** See §8.

**Settings tab.**

- Name and slug. Changing the slug warns that the style URLs change; attached overlays are unaffected.
- The overlays using this style.
- Delete.

There is no Fields tab, because CSS has no data fields.

### Overlay editor

The Settings tab gains a **Style** picker: _None_ or any style, with a link to the attached style's editor. `EditorData` adds the list of styles (`{slug, name}`). Saving the choice re-runs the preview.

## 8. Previews

**Preview sessions.** `PreviewSession` gains an optional style override, `style?: { slug, buffers }`. The effective style is the override when present, otherwise the overlay's saved style.

**Serving.**

- Preview frames link the effective style through `GET /o/_preview/<id>/_style/<path>`.
- That route serves the session's style buffers, falling back to the saved style files, so relative `url()`s resolve as in production.
- It is registered before `/o/_preview/:id/*`. Overlay paths cannot start with `_`, so the two never collide.

**Overlay editor.** The preview shows the overlay with its attached style, as OBS would.

**Style editor.**

- A **Preview with** picker chooses the overlay that renders the style. Overlays using the style come first; any overlay can be picked to try the style on it.
- The default is the first overlay using the style, otherwise the first overlay. If no overlays exist, the pane says so.
- A new `previewStyle({ style, overlay, buffers, previewId })` action creates or updates a session for that overlay. The session overrides the overlay's style with this style and its unsaved buffers. Edits re-preview after a 300 ms debounce.
- A template error from the previewed overlay shows in the error banner without jumping to a file, because the template isn't part of the style.

## 9. Errors

| Case                                         | Result                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| Delete a style that overlays use             | `in_use`, naming the overlays                                                    |
| Attach an unknown style                      | `invalid`                                                                        |
| Unknown style or style file (editor)         | `not_found`                                                                      |
| A file type styles don't allow               | `invalid`, listing the allowed types                                             |
| Rename or delete `style.css`                 | `invalid`                                                                        |
| PostgreSQL down                              | Saves fail with `unavailable`; serving and injection keep working from the cache |
| `/o/_styles/…` with an unknown style or file | `404`                                                                            |

`OverlayErrorCode` gains `in_use`. Errors are matched with `isOverlayError`, never `instanceof`.

## 10. Testing

**Unit (`tests/unit/overlays/`):**

- `injectStyle` placement: with `<head>` (with and without attributes), with only `<html>`, with only a doctype, and with none of them. The link never lands before the doctype.
- Style file-type validation.
- `bundleRev` changes when a style file changes, when a style is attached and when one is detached.
- Preview layering: style buffers over saved style files, and the override over the overlay's own style.

**Integration (`tests/integration/overlays.test.ts`, disposable `DATABASE_URL`):**

- Create a style and attach it; `GET /o/<slug>/` contains the injected link.
- `GET /o/_styles/<slug>/style.css` returns `200` with an `ETag`, and `304` on `If-None-Match`. A relative asset path resolves.
- Deleting an attached style returns `in_use`. After detaching, the delete succeeds.
- Duplicating an overlay keeps its style.
- A fresh `load()` restores the overlay-to-style mapping.
- `POST /api/styles/<slug>/files` rejects `.js` and `.njk`.

## 11. Documentation changes

- `Docs/Specs/overlays.md` §3: replace "Sharing partials between overlays" with "Sharing partials or scripts between overlays (shared styles: `overlay-styles.md`)".
- `Docs/Specs/contracts/overlays.md`:
  - add `/o/_styles/<slug>/<path>` and `/o/_preview/<id>/_style/<path>` to the routes table;
  - document the injected `<link data-iengineer-style>` and where it goes;
  - extend the definition of `rev`.
- `AGENTS.md`, overlay bullets: add one line saying that styles hold CSS and assets only, are injected (templates don't reference them), and can't be deleted while in use.

## 12. Acceptance criteria

1. A style created on `/styles` with `style.css` and a `woff2` font can be attached to two overlays. Both render with the font, and neither overlay holds a copy of the files.
2. Saving `style.css` reloads both overlays in OBS within about 5 s.
3. An overlay's own CSS overrides a rule from its style.
4. Unsaved style edits show in the style editor's preview for the chosen overlay.
5. Deleting a style in use is refused and names the overlays. After both are detached, it deletes.
6. With PostgreSQL stopped, attached overlays still render with their style.
