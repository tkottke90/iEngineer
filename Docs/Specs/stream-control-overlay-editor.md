# Design: Stream Control overlay editor

**Status:** Implemented 2026-12-15 on `feat/stream-control-overlay-editor`, with the results and deviations at the end.
**Scope:** `apps/frontend` (the editor page, its model, a code editor component, service calls, shared dialogs) and `packages/types` (the editor's data types, moved from `apps/server`). No server behaviour change.
**Builds on:** `Docs/Specs/stream-control-overlay-list.md` (project 2), `Docs/Specs/server-overlays-editor.md` (the routes), `Docs/Specs/overlays.md` (§9 previews), the hub's editor UI (`apps/hub-server/src/overlays/ui/`, ported).
**Part of:** Stream Control, project 3a. Project 3b adds the Field reference and Metrics panels (they insert at the cursor) as tabs beside Settings.

## Intent

Opening an overlay from the list edits it: its files in a code editor, the rendered overlay in a preview, its settings, saved with one Save in the sub-header. The server has every route; `/stream-control/overlays/:slug` is a holding page.

## Non-goals

- Field reference and Metrics (3b).
- Shared styles (`/api/v1/styles`): an overlay attaches one by slug; editing styles is separate work.
- Live collaboration: a second editor's save is a conflict (§4), not a merge.

## 1. The page and its layout (C)

Route `/stream-control/overlays/:slug` (replaces the holding page), loading `GET /api/v1/overlays/:slug` (`EditorData`: settings, files, attachable styles). Loading: `Loading <name or slug>…`. Unknown slug (404): `No overlay called <slug>` and a link to the list. Server down: the reason and **Retry**.

Sub-header (`StreamControlLayout page="overlays"`): Overview and Overlays; a back link `‹ <name>` to `/stream-control/overlays`; on the right the OBS URL with Copy URL and **Save** (disabled with nothing unsaved; `Saving…` while working). The unsaved count (`2 unsaved changes`, empty when none) is at the right end of the editor panel's header row, across from Editor | Preview and the file name (`Docs/Specs/stream-control-obs-url-header.md`).

From `lg`: two columns, a side column (about 18rem) and the editor/preview panel filling the rest, at the window's height (`AppLayout fill`); each panel scrolls inside itself.

- Side column: **Files** above **Settings**, half the height each, scrolling. (3b makes Settings a tab beside Fields and Metrics.)
- Editor/preview panel: an **Editor | Preview** toggle with the open file's name beside it; CodeMirror or the rendered overlay below. The toggle is remembered in this browser.

Below `lg`: one column, the editor/preview panel first (about 60% of the window high), then Files, then Settings.

## 2. Files

The list: `index.njk` (the entry) first, the rest by path; each row the path and size; `●` on a file with unsaved changes; the open file highlighted. A text file opens in the editor (switching the panel to Editor). An image shows itself (from `/o/<slug>/<path>`); a font or other binary file shows its type and size and cannot be edited.

Panel actions:

- **New file** (+): a dialog for the path (`partials/header.njk`, `script.js`), checked against the server's path and type rules. It opens with starter content for its type (JS: a comment on reacting to data, as the hub's `NEW_FILE_CONTENT`; others empty) and is unsaved (`●`) until Save.
- **Upload** (⇪): a file picker (several at once), uploaded at once; same-named files are replaced, and the dialog names them first, asking when one has unsaved edits. A name the server would refuse is made safe first, the same way in the browser and the server (`uploadName` in `packages/types`): `Schedule view@1x.png` is saved as `Schedule-view-1x.png`.

Row actions (a `⋯` menu): **Rename** (a dialog for the new path; at once on the server; unsaved edits follow the file) and **Delete** (a confirm dialog; at once; a file with unsaved edits says they will be lost). The entry file has neither.

Below the overlay's files, in the same scroll, the style chosen in Settings lists its files (without `style.css`); a click inserts one at the cursor as an `<img>`, `<link>`, `url()` or `@font-face` (`Docs/Specs/stream-control-style-assets.md`).

Rename, delete and upload change the set of files, so they go to the server at once, as on the hub; content edits and settings wait for Save. Server errors (bad path, type not allowed, size limit) show in the dialog.

## 3. Editor and preview

The editor: CodeMirror 6 in its own chunk (dynamic `import()`), ported from the hub's `cm.ts` to `src/components/code-editor/`.

- Highlighting by extension: `.njk` and `.html` as HTML, `.css`, `.js`. Line numbers, search, bracket matching, undo.
- Autocomplete of data field names inside `{{ … }}` from `OVERLAY_FIELDS` (`@iracing-engineer/types`).
- One view, one state per file: switching files keeps each file's undo history and cursor.
- Cmd/Ctrl-S runs Save from anywhere on the page.
- While the chunk loads: `Loading the editor…`.

The preview:

- An iframe of the server's preview session: `POST /:slug/preview` with the unsaved file buffers and the last `previewId`, which answers `{ id, url, error }`; the frame loads `url`. It renders when Preview is shown and 500 ms after typing stops; not while the Editor shows. An expired session gets a new one.
- **Live | Sample** (`?source=sample`) above the frame, remembered in this browser.
- An overlay with a size is drawn at that size and scaled down to fit (`fitScale`); `Any size` fills the panel. A checkerboard behind it shows transparency, as OBS composites it.
- Settings (size, style) reach the preview after Save: the preview layers file buffers, not settings.

Render errors: a red bar above the frame (`index.njk:12  unexpected token`). Clicking it switches to Editor, opens the file and puts the cursor on the line, highlighted. The Preview toggle shows `⚠` while the last render failed.

## 4. Save, conflicts, leaving, settings

Save (the button or Cmd/Ctrl-S), everything unsaved, in order:

1. Settings checked locally (slug rule, size limits 7680 × 4320, poll interval at least 250 ms); a problem stops the save and shows in Settings.
2. Each unsaved file: `PUT /:slug/files/<path>` `{ content, expectedEtag, force: false }` (`expectedEtag` null for a new file). A saved file clears its `●` and takes the new etag; `conflict` is set aside; any other error is noted and the rest carry on.
3. Conflicts: a dialog names the files (`style.css was changed elsewhere since you opened it`): **Overwrite** saves them with `force: true`; **Keep editing** leaves them unsaved.
4. Changed settings: `PATCH /:slug` with only those fields, after the files so a new slug cannot strand them. A new slug moves the page to its address (replacing the history entry).

Then the unsaved count reaches zero (and `Saved` shows briefly), or what failed shows in red beside Save (`style.css not saved: <reason>`). The unsaved count is the unsaved files plus one when any setting changed.

Leaving with unsaved changes: closing or reloading the tab gets the browser's warning (`beforeunload`); an in-app link (the back link, Overview, the header nav) opens `Leave without saving 2 changes?`, **Stay** focused, **Leave** discards.

The Settings panel: Name; Slug (a note: changing it changes the OBS URL); Width and Height (blank: any size); Poll interval in ms (`updates every 1.0 s`); Live; Style (`No style` and the server's styles). Edits are drafts until Save; a changed field shows `●`. The OBS URL and Copy URL are in the sub-header, beside Save (`Docs/Specs/stream-control-obs-url-header.md`).

## 5. Structure

- `packages/types/src/overlays.ts` adds `EditorData`, `EditorFile`, `PreviewResult`, `RenderErrorInfo`, `StyleOption`, moved from `apps/server` (which re-exports them, unchanged).

| Frontend                                | Holds                                                                                                                                                                                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/overlays.service.ts`          | `getOverlay`, `saveFile` (`expectedEtag`, `force`), `renameFile`, `deleteFile`, `uploadFiles` (multipart), `previewOverlay` (`buffers`, `previewId`), `updateSettings`                                                                                |
| `models/overlay-editor.model.ts`        | `OverlayEditor`: settings and their drafts, files, drafts per file, the open file, the unsaved count; `save()` in §4's order (returning conflicts and errors), `overwrite(paths)`, `newFile`, `rename`/`remove` (moving or dropping drafts), `upload` |
| `components/code-editor/`               | `CodeEditor` (loads `cm.ts` on demand; `openFile`, `goToLine`, `onChange`, `onSave`) and `cm.ts` (languages, autocomplete, keys)                                                                                                                      |
| `components/dialog.tsx`                 | `Modal` and `ConfirmDialog`, moved from `overlays.tsx`                                                                                                                                                                                                |
| `routes/stream-control/overlay-editor/` | the page, `files-panel`, `settings-panel`, `editor-panel` (toggle, editor, preview, error bar), pure `fitScale(width, height, box)`                                                                                                                   |

Dependencies, exact, in `apps/frontend` only, as the hub: `codemirror` 6.0.2, `@codemirror/autocomplete` 6.20.4, `@codemirror/lang-css` 6.3.1, `@codemirror/lang-html` 6.4.12, `@codemirror/lang-javascript` 6.2.5, `@codemirror/state` 6.7.6, `@codemirror/view` 6.44.2. The chunk's size goes in the results.

## 6. Testing

Frontend (Vitest):

- Model: unsaved files and the count (with settings); `save()`'s order and outcome (files, then settings; conflicts set aside; other errors noted); a slug change; a new file saved with a null etag; Overwrite with `force`; rename carrying a draft; delete dropping one; upload replacing files.
- Service: each route, method and body, the multipart upload included.
- Page, with `CodeEditor` replaced by a `<textarea>` stand-in (CodeMirror does not run in jsdom): layout; opening files; the new, rename, delete, upload, conflict and leave dialogs; Save's count and errors; settings validation; the preview's render 500 ms after typing stops (fake timers); the error bar's jump to file and line; Live | Sample; unknown and failed loads.
- `fitScale`; `cm.ts`'s language by extension and autocomplete source (pure).

Browser (headless Chrome), against the overlay list's harness (the server's own routes on a disposable database, `requireUser` bypassed): open an overlay; type in CodeMirror and see the preview follow (Sample data); a render error and the jump to its line; new file, upload, rename, delete; Save; a conflict made by saving in a second tab, then Overwrite; a slug change; the leave warning. Screenshots at 1440 and 375 px.

Gates: the frontend's typecheck, tests and build; the server's typecheck and tests; the root lint.

## 7. Rollout

Branch `feat/stream-control-overlay-editor`, one commit per step, each green:

1. Shared types, the service calls, the dialogs moved to `components/dialog.tsx`.
2. The editor model.
3. The code editor component (CodeMirror on demand).
4. The page: layout, files, settings, Save, conflicts, the leave guard.
5. The preview: toggle, render, Live | Sample, scaling, errors.
6. Docs: this spec's status and results.

## Results

Build: CodeMirror is its own chunk, `cm-*.js` 568 kB (195 kB gzip), downloaded only by the editor. The main bundle grew from 70.7 to 78.7 kB gzip for the editor page.

The browser check ran as the overlay list's did: the server's own overlay routes in a temporary harness over a disposable database (`iracing_engineer_overlays_test`, migrated, then dropped), sign-in bypassed (`requireUser` passes; `/api/v1/auth/me` answers a stand-in), Vite dev proxying to it, headless Chrome with focus emulation typing with `Input.insertText` and keys. On the seeded `driver-tag`:

- Loaded with the entry open in CodeMirror, `‹ Driver tag` in the sub-header.
- Typed a line: `1 unsaved change`; Preview with Sample showed the unsaved text inside the frame.
- A broken tag on line 20: the error bar read `index.njk:20  unexpected token: %}`, the toggle `Preview ⚠`; clicking the bar put the cursor on line 20 with the bad token selected. Cmd-Z undid it.
- Save: `Saved`; the server held the edit.
- A second tab saved the entry; this tab's next Save asked `index.njk was changed elsewhere since you opened it`; Overwrite saved over it (the server held this tab's text).
- New file `script.js`: `● new`, opened, `1 unsaved change`; saved.
- Uploaded a PNG: listed and shown as a 4×4 image from `/o/<slug>/badge.png`.
- Renamed `script.js` to `app.js`, then deleted it after `Delete app.js? This cannot be undone.`
- An unsaved name, then the header's Home link: `Leave without saving 1 change?`; Stay kept the page.
- Slug `driver-tag-2` with Save moved the page to `/stream-control/overlays/driver-tag-2`.
- No page errors. Screenshots at 1440 (editor, preview, error jump) and 375 (editor first).

The check found one bug, fixed (`0f9ef86`): the editor's grid column (`1fr`) grew to CodeMirror's longest line, so at 1440 px the panel was 1,743 px wide; `minmax(0, 1fr)` and `min-w-0` keep it in the window.

Tests: frontend 768 (40 for the page, 30 for the model, 20 for CodeMirror's helpers, 4 for `fitScale`, 8 more for the service, 20 more for the path helpers); server unit and overlay integration tests pass (the known failure "fill in a session's identity from a later session_start" stays). CodeMirror's view runs in jsdom, so `cm.test.ts` checks change reports and the line jump on a real view; the page tests replace the editor with a textarea.

## Deviations

- The code editor keeps one view and a state per file (the hub remounted the editor per file, losing undo history); its handle gains `forget(path, text?)` so a file renamed, deleted or uploaded over reopens from its new text.
- The code editor stays mounted, hidden, while the preview shows, so each file keeps its history.
- The frame reloads by its `key` (a render counter): a preview session keeps its URL while its files change.
- `ConfirmDialog` gains `cancelLabel` (the leave question's `Stay`); `Field` takes any label (a changed setting shows `●` in it); `StreamControlLayout` gains a `title` slot (the back link).
- The model takes the file rules from `overlays.utils.ts` (`filePathProblem`, `isTextKind`, `starterContent`, `ENTRY`), mirroring the server's.
- Settings drafts hold numbers as typed strings, so a half-typed value is not lost; Save converts them.
