# Design: Stream Control styles

**Status:** Implemented 2026-12-16 on `feat/stream-control-styles` (results and deviations at the end).
**Scope:** `packages/types` (the style payload types), `apps/server` (imports them; no behaviour change), `apps/frontend` (a Styles list and style editor under Stream Control; the overlay editor and list refactored onto shared pieces).
**Builds on:** `Docs/Specs/overlay-styles.md` (what a style is, its rules and routes), `Docs/Specs/stream-control-overlay-list.md`, `Docs/Specs/stream-control-overlay-editor.md`, `Docs/Specs/stream-control-obs-url-header.md` (the unsaved count in the editor panel).

## Intent

Shared overlay styles (CSS and assets injected into every overlay that uses one) have a server API but no page since the hub was replaced. Stream Control gains a Styles page beside Overview and Overlays: a card list and an editor per style, built like the overlay pages and sharing their parts.

## Non-goals

- Previewing a style's CSS on an overlay (the old hub's "Preview with" picker). Preview shows images and SVG only.
- Showing each overlay's style on the Overlays list.
- Server changes beyond moving types.

## 1. Navigation and the list

- The sub-header reads **Overview | Overlays | Styles**. Routes: `/stream-control/styles` and `/stream-control/styles/:slug`.
- The list: cards in the Overlays grid, and a **New style** card. Each card:
  - name and slug;
  - **Used by**: each attached overlay, linking to its editor; `Not used` when none;
  - `n files · size` and the last update;
  - **Duplicate** (the overlay dialog, prefilled: `<name> (copy)`, `<slug>-copy`) and **Delete** (a confirm; a style in use is refused, and the dialog shows the server's message naming the overlays).
- **Create**: the overlay dialog without the size fields (a name; a slug filled from the name until edited). The server starts the style with a minimal `style.css`; success opens its editor.
- Empty: `No styles yet: create one, then attach it to an overlay in its Settings.`
- Failures as on Overlays: a load error with Retry; server errors through `overlayError`.

## 2. The style editor

The overlay editor's layout: a side column (Files, then Settings) beside the editor panel.

- **Sub-header**: `‹ <name>` back to the list; on the right **Save** only (no OBS URL). Save and Cmd/Ctrl-S, the conflict dialog (Overwrite / Keep editing) and the leave guard as in the overlay editor.
- **Files** (no tabs): the overlay editor's file list, with:
  - `style.css`, the entry, pinned first; it cannot be renamed or deleted;
  - **New file**: `.css` or `.svg` (the text types a style takes);
  - **Upload**: `.css`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.woff2`;
  - other types refused before reaching the server, the allowed list in the message.
- **Settings**: **Name**; **Slug** (`Changing it changes the style's file URLs; attached overlays follow it.`); **Used by** (the attached overlays, linked; `Not used`). Drafts until Save; a changed field shows `●` and counts as one unsaved change.
- **Editor panel**: the header row `[Editor] [Preview] <file>`, the unsaved count at its right end.
  - Editor: CSS and SVG in CodeMirror; an image shows itself, a font its type and size, from `/o/_styles/<slug>/<path>`.
  - Preview: enabled only when the open file is an image or SVG; otherwise disabled, titled `Preview shows images and SVG files`, and opening such a file while Preview shows returns to Editor. The picture is centred on the preview's checkerboard: an SVG from its current text (unsaved edits show at once), an image from the saved file. No Live | Sample.
- An unknown slug: `No style with that slug`, with a link to the list; other load failures: the error with Retry.

## 3. Code

- **Types**: `StyleMeta`, `StyleListItem`, `StyleEditorData` and `PreviewTarget` move from `apps/server` (`entities/overlays/store.ts`, `editor-api.ts`) to `packages/types/src/overlays.ts`; the server imports them.
- **Service** `services/styles.service.ts`, as `overlays.service.ts`: `listStyles`, `createStyle`, `duplicateStyle`, `deleteStyle`, `getStyle`, `updateStyle` (name, slug), `saveStyleFile`, `renameStyleFile`, `deleteStyleFile`, `uploadStyleFiles`.
- **Model** `models/bundle-editor.model.ts`: `BundleEditor<Meta, Draft, Patch>`, what `OverlayEditor` holds today for any bundle: status, error, meta, settings draft, files, drafts, new paths, the open file; `unsavedFiles`, `settingsChanged`, `unsavedCount`; `content`, `buffers`, `edit`, `newFile`, `save` (files, then settings), `overwrite`, `rename`, `remove`, `upload`. A `BundleKind` supplies the differences: `entry`, `fileProblem(path, text)`, `starter(path)`, `fileUrl(slug, path)`, the API calls (`load`, `saveFile`, `renameFile`, `deleteFile`, `uploadFiles`, `updateSettings`), and `draftOf` / `patchOf` / `problemOf`. `OverlayEditor` is a `BundleEditor` of the overlay kind (with its style options); `StyleEditor` of the style kind (with `usedBy`). `filePathProblem` (`overlays.utils.ts`) takes the allowed types.
- **Editor components** move to `routes/stream-control/bundle-editor/`, typed against `BundleEditor`: the files panel, `use-save`, `use-leave-guard`, the save bar and save status, the conflict and leave dialogs, and the editor panel's shared part (the view buttons, file name and status; the CodeMirror or file host). Each page passes its Preview: the overlay's preview frame, the style's picture view. Overlay-only: the preview session, the Fields, Metrics and Utility tabs, the OBS URL, the overlay settings.
- **List components**: the card grid, the create/duplicate dialog (size fields for overlays only) and the delete confirm move to a shared module; `overlays.tsx` keeps its card body, `styles.tsx` adds its own. `models/style-list.model.ts` mirrors `OverlayList` (load, create, duplicate, delete).
- **Pages**: `routes/stream-control/styles/` (the list, the editor page, the settings panel, the picture preview).

## 4. Testing

- Types and server: `packages/types` builds; the server's typecheck and Mocha suite pass unchanged.
- Frontend (Vitest):
  - `BundleEditor`: the `OverlayEditor` tests, through the overlay kind; for the style kind, `style.css` as the entry, a `.js` new file refused with the style types, Save patching only a changed name or slug, a new slug returned.
  - The styles service: each call's method, path and body (the overlay service's stubbed requester).
  - `StyleList`: load; create and duplicate add a card; delete removes it; `in_use` keeps it and returns the message.
  - The Styles list: the card's parts, the New style card and the empty state; create opens the editor; Duplicate prefilled; Delete asks, and a refusal shows in the dialog.
  - The style editor: `style.css` pinned; Settings (name, slug, Used by); the unsaved count and Save; the leave guard; Preview disabled on CSS and enabled on SVG or an image; an SVG preview shows the unsaved text; an unknown slug.
  - The overlay pages' tests stay green through the refactors; the sub-header shows three links.
- Browser (headless Chrome, the harness, now also serving `/api/v1/styles` and `/o/_styles`): create a style; add `logo.svg` and type into it, the preview following before Save; upload a PNG; edit `style.css` and Save; attach the style to `driver-tag` in its Settings and see the CSS in the overlay preview; Delete the style from the list: refused, naming Driver tag. Screenshots at 1440 and 375 px, no horizontal overflow.

Gates: the frontend's typecheck, tests and build; `packages/types` build; the server's typecheck and tests; the root lint.

## 5. Rollout

Branch `feat/stream-control-styles`, one commit per step, each green:

1. The style types into `packages/types`; the styles service.
2. Refactor: `BundleEditor` and the shared editor components; overlays only, no behaviour change.
3. Refactor: the shared list pieces (grid, dialogs).
4. `StyleList` and the Styles list page; the sub-header link and routes.
5. `StyleEditor` and the style editor page (files, settings, picture preview).
6. Docs: this spec's status and results; `overlay-styles.md` §7 points to these pages.

## Results

The browser check ran on the overlay editor's harness (the server's own overlay, style and metrics routes over a disposable database, migrated, then dropped; sign-in bypassed), with Vite dev proxied to it and headless Chrome with focus emulation, at 1440 px:

- The sub-header read `Overview | Overlays | Styles`, Styles current. With no styles, the empty text showed after the New style card.
- New style: `Team colours` filled the slug `team-colours`; Create opened `/stream-control/styles/team-colours` with `style.css` (316 B, the server's starter) and no actions on it; Preview disabled, titled `Preview shows images and SVG files`.
- New file `logo.svg`, typed an 80 px circle: `1 unsaved change`; Preview showed it from the unsaved text (an 80 px wide image).
- Opening `style.css` from Preview went back to Editor, Preview disabled. The upload picker took `.css,.svg,.png,.jpg,.jpeg,.gif,.webp,.woff2`; a 64×32 PNG uploaded, and its preview loaded from `/o/_styles/team-colours/badge-test.png` at 64×32.
- `style.css` set to `html { --team-colour: rgb(255, 0, 0); }`; Save read `Saved`.
- On `driver-tag`, Settings → Style `Team colours`, Save: the preview (Sample) held the injected `<link data-iengineer-style>` and `--team-colour` was `rgb(255, 0, 0)`.
- The list card read `Team colours · team-colours · Used by Driver tag · 3 files · 287 B · updated just now`. Delete was refused in the dialog: `Style "Team colours" is used by Driver tag. Detach it from those overlays first.`; the card stayed.
- The list and the editor were 1440 px wide at 1440 and 375 px wide at 375. No page errors. Screenshots: the list (1440, 375), the editor with the SVG preview (1440), the editor (375).

Tests: frontend 946 in all (877 before), 69 new: styles service 11, file kinds and `isPicture` 8, `StyleList` 9, the Styles page 13, the style editor model 12, the style editor page 16; the sub-header test now expects three links. The overlay editor's and list's tests passed unchanged through both refactors. Server 2164 and the types build unchanged. Main bundle 89.8 kB gzip (87.2 before).

## Deviations

- The overlay editor's side tabs stayed overlay-only: the style editor has no tabs, so its Files panel has its own `Files` heading.
- `ListStatus` became `ListError` (the error line with Retry); each page keeps its own loading text.
- `attempt` (a request as an outcome) is now exported from the overlay list model and takes the noun, so `StyleList` shares it.
- `Setting` and `Dot` moved to `bundle-editor/setting.tsx` for both settings panels.
- Formatting: the touched files follow the code around them; Prettier is not run on `apps/frontend` (106 files already differ from it).
