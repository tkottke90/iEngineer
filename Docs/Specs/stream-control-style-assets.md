# Design: a style's assets in the overlay editor

**Status:** Implemented 2026-12-16 on `feat/stream-control-style-assets` (results and deviations at the end).
**Changed by** `Docs/Specs/overlay-public-urls.md`: style files are served under each overlay's keyed URL, so inserted URLs are relative, `_style/<asset>` (`../_style/<asset>` from a stylesheet in a folder), not `/o/_styles/<style>/<asset>`.
**Scope:** `apps/frontend` only: the overlay editor's Files tab and the shared files panel. No server or contract change.
**Builds on:** `Docs/Specs/stream-control-styles.md` (styles, the style editor), `Docs/Specs/stream-control-overlay-editor.md` §2 (the Files tab), `Docs/Specs/stream-control-overlay-references.md` (inserting at the cursor), `Docs/Specs/overlay-styles.md` (`/o/_styles/<slug>/<path>`).

## Intent

A style's files (a team logo, a font) are served at `/o/_styles/<style>/<path>`, but nothing in the overlay editor shows them: a user has to know the URL and type it. The Files tab lists the chosen style's files under the overlay's own, and a click inserts the asset at the cursor, as Fields, Metrics and Utility do.

## Non-goals

- Inline SVG (pasting a style's SVG markup into a template): templates cannot read a style's files, by design (`overlay-styles.md` §3). Assets go in as `<img>`, `<link>`, `url()` or `@font-face`.
- Inserting the overlay's own files: a click on one still opens it.
- Server changes.

## 1. The Style list in the Files tab

```
FILES                                  + ⇪
index.njk                          498 B
partials/row.njk                   1.2 KB
logo.png                           3.4 KB
STYLE · TEAM COLOURS
logo.svg                           1.1 KB
fonts.css                           220 B
fonts/orbitron.woff2              14.0 KB
```

- One scrolling list: the overlay's files, then a heading `Style · <name>` (a link to `/stream-control/styles/<slug>`), then the style's files by path, without `style.css` (the entry stylesheet the style already injects).
- The style is the one chosen in Settings' Style dropdown, saved or not.
- No style chosen: `No style. Choose one in Settings to use its files here.` A style with only `style.css`: `<name> has no other files.`
- Rows show the path and size, with no `⋯` menu (a style's files are edited on the Styles page); each row's `title` is the text a click inserts.
- A click inserts at the cursor as Fields and Metrics do: from Preview it switches to the editor; with an image open it opens `index.njk` first; the file becomes unsaved.
- Loading: `Loading <name>…`. A failure: `Couldn't read <name>` with Retry; the overlay's files are unaffected.

## 2. What a click inserts

URLs are absolute paths, `/o/_styles/<style>/<path>`: they work in OBS, in the preview and from any overlay file.

| Asset                                                     | Into a template (`.njk`, `.html`, `.svg`, other)                                                                                   | Into CSS                                                                                                            |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Image or SVG (`png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`) | `<img src="/o/_styles/team-colours/logo.svg" alt="logo">`                                                                          | `url("/o/_styles/team-colours/logo.svg")`                                                                           |
| CSS                                                       | `<link rel="stylesheet" href="/o/_styles/team-colours/fonts.css">`                                                                 | `@import url("/o/_styles/team-colours/fonts.css");`                                                                 |
| Font (`woff2`)                                            | `<style>@font-face { font-family: "orbitron"; src: url("/o/_styles/team-colours/fonts/orbitron.woff2") format("woff2"); }</style>` | `@font-face { font-family: "orbitron"; src: url("/o/_styles/team-colours/fonts/orbitron.woff2") format("woff2"); }` |

- Into JavaScript or JSON (`.js`, `.mjs`, `.json`): the URL in quotes, `"/o/_styles/team-colours/logo.svg"`.
- `alt` and the font family are the file name without folders or extension (`fonts/orbitron.woff2` → `orbitron`).
- The text goes in as it is (no placeholder); the cursor ends after it.
- The target file is the open file when it is text, else `index.njk` (where the insert will go).
- An unsaved Style choice still inserts its URLs: images load at once; the style's CSS is injected once the choice is saved.

## 3. Code

- `overlay-editor/references.utils.ts`: `styleAssetSnippet(styleSlug, assetPath, targetPath)`, the table above.
- `bundle-editor/files-panel.tsx`: an optional `children` slot after the list; the list and the slot share one scrolling container. The style editor passes nothing.
- `overlay-editor/style-assets.tsx`: `StyleAssets({ editor, onInsert })` reads the draft `styleSlug` and the style's name (`editor.styles`); loads `getStyle(slug)` (`services/styles.service.ts`) when the slug changes, ignoring an answer for a slug no longer chosen; renders the heading, rows, and the empty, loading and error lines; a click calls `onInsert(styleAssetSnippet(slug, path, target))`.
- `overlay-editor/overlay-editor.tsx`: passes `<StyleAssets editor={editor} onInsert={insert} />` to the files panel.

## 4. Testing

- Vitest: `styleAssetSnippet` (each type into a template, CSS and JS; `alt` and font family from a nested path); `StyleAssets` (the style's files without `style.css`; the heading's link; no style; only `style.css`; loading, then error and Retry; a new dropdown choice reloads, a stale answer ignored; a click calls `onInsert` with the snippet); the page (the Style section under the overlay's files; from Preview, a click switches to the editor and inserts the `<img>` through the editor handle). The style editor's tests stay green.
- Browser (headless Chrome, the harness): a style `Team colours` with `logo.svg`, attached to `driver-tag`; the Files tab shows `Style · Team colours` with `logo.svg` and no `style.css`; a click inserts the `<img>`, and the preview (Sample) shows the image loaded; with the overlay's `style.css` open, a click inserts `url(...)`; one scroll; screenshots at 1440 and 375 px.

Gates: the frontend's typecheck, tests and build; the root lint.

## 5. Rollout

Branch `feat/stream-control-style-assets`, one commit per step, each green:

1. `styleAssetSnippet` and its tests.
2. The files panel's slot, `StyleAssets`, and the wiring, with tests.
3. Docs: this spec's status and results; the overlay editor spec's Files section.

## Results

The browser check ran on the overlay editor's harness (the server's own overlay and style routes over a disposable database, migrated, then dropped; sign-in bypassed), with Vite dev proxied to it and headless Chrome with focus emulation, Sample chosen. Through the API: a style `Team colours` with a 60 px red `logo.svg`, attached to `driver-tag`.

- The Files tab read `index.njk`, then `Style · Team colours` (linking to `/stream-control/styles/team-colours`) and `logo.svg 111 B`; no `style.css`. Both lists sat in one scrolling box (`overflow-y: auto`; the overlay list itself does not scroll).
- The row's `title` was `<img src="/o/_styles/team-colours/logo.svg" alt="logo">`. With the cursor after `Now driving</div>`, a click inserted exactly that; the preview (Sample) loaded the image (`complete`, 60 px wide).
- With the overlay's `extra.css` open, a click inserted `url("/o/_styles/team-colours/logo.svg")`. The first run showed the row's tooltip still offering the `<img>`: the list did not re-render when another file opened. It now reads the open file, and the tooltip read `url(...)`.
- Style set to No style: `No style. Choose one in Settings to use its files here.`
- 1440 and 375 px wide at those widths; no page errors. Screenshots at 1440 (the list beside the inserted line) and 375 (the Files tab under the preview showing the logo).

Tests: frontend 971 (948 before), 23 new: `styleAssetSnippet` 9, `StyleAssets` 12 (one for the tooltip fix), the page 2.

## Deviations

- None in behaviour. The tooltip fix above came from the browser check.
