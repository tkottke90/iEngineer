# Design: the overlay editor's OBS URL in the sub-header

**Status:** Implemented 2026-12-16 on `feat/stream-control-obs-url-header` (results and deviations at the end).
**Scope:** `apps/frontend` only: the overlay editor's sub-header, its Settings panel, the editor panel's header row, a shared labelled-value component.
**Builds on:** `Docs/Specs/stream-control-overlay-editor.md` §4 (the Settings panel), `Docs/Specs/stream-control-overlay-list.md` (Copy URL, `copyText`), `Docs/Specs/stream-control-overview.md` (the sub-header).

## Intent

The OBS URL at the bottom of the Settings panel overflows its container. It moves to the sub-header, beside Save, labelled the way Home labels Track and Session, with the whole URL in a tooltip and the text capped in width.

## Non-goals

- Changing the Overlays list's card (its Copy URL and its failure message stay).
- Showing a URL for an unsaved slug.

## 1. The sub-header

```
                                                      OBS URL
[Overview] [Overlays] ‹ Stint comparison    http://…/o/stint-comparison/  [Copy URL]   1 unsaved change [Save]
```

- An `ObsUrl` group goes in the sub-header's actions, before the save bar: the labelled URL, then a Copy URL button.
- The URL: label `OBS URL` in Home's style (small, muted, uppercase, above the value); the value capped at `36ch`, truncated with an ellipsis, `title` holding the whole URL.
- Copy URL: `ht-navkey`, like Save. It copies with `copyText` (the Clipboard API, else the `execCommand` fallback over plain http). It reads `Copied` for 2 s, or `Copy failed` for 2 s when both ways fail; its `title` holds the URL, so it can still be read and copied by hand.
- Below the `md` breakpoint the label and URL are hidden: only Copy URL shows.
- The URL is built from the saved slug, the one OBS loads now: while a slug edit is unsaved, it stays on the old URL, and follows after Save. Settings keeps its note on the slug (changing it changes the OBS URL).
- Shown only when the editor is ready, as the save bar is.
- The Settings panel's OBS URL block (label, URL, Copy URL, its timer) is removed.

## 1b. The unsaved count (added before merging)

The unsaved count leaves the sub-header for the editor panel's header row, at its right end, across from the view buttons and the file name:

```
[Editor] [Preview] index.njk                                   1 unsaved change
```

- The same text as before: `Saved` briefly after a save, else `n unsaved change(s)`, empty when none; `aria-live="polite"`.
- Shown in both views (in Preview it sits after Live | Sample), so it stays in sight while previewing.
- The sub-header keeps Save and a save's error message (`role="alert"`).
- Built as `SaveStatus` in `overlay-editor.tsx`, passed to `EditorPanel` as a `status` slot (`ml-auto` in the row), so the panel stays unaware of saving.

## 2. Components

- `components/layout/labelled-value.tsx`: `LabelledValue({ label, title?, class?, children })`, the markup of Home's session strip (`routes/home/session-strip.tsx`) moved as it is; `title` goes on the value. The session strip uses it in place of its private `Field`. (Named apart from the form `Field` in `components/dialog.tsx`.)
- `overlayUrl(slug)` (`<origin>/o/<slug>/`) moves from `routes/stream-control/overlays.tsx` to `routes/stream-control/overlays.utils.ts`; the list's card and `ObsUrl` use it.
- `routes/stream-control/overlay-editor/obs-url.tsx`: `ObsUrl({ slug })`; its timer is cleared on unmount.
- `overlay-editor.tsx`: when ready, the actions are `ObsUrl` with `editor.meta.value.slug`, then the save bar.
- `settings-panel.tsx`: the OBS URL block, its `copied` signal, timer and `copyText` import go.

## 3. Testing

- Vitest: `LabelledValue` (label, value, `title`); `ObsUrl` (the URL from the slug, `title` on the value and the button, `Copied` after a copy and `Copy URL` again after 2 s with fake timers, `Copy failed` when `copyText` resolves false); the page (the URL and Copy URL in the sub-header beside Save, the saved slug kept while a slug edit is unsaved); Settings without the OBS URL. The session strip's and the list's tests stay green.
- Browser (headless Chrome, the harness): at 1440 px, on an overlay with a long slug, no horizontal overflow (`scrollWidth` equals the viewport width), the URL truncated, its `title` the whole URL; Copy URL reads `Copied`. At 375 px only the button shows, still no overflow. Screenshots at both widths.

Gates: the frontend's typecheck, tests and build; the root lint.

## 4. Rollout

Branch `feat/stream-control-obs-url-header`, one commit per step, each green:

1. `LabelledValue` and `overlayUrl` shared.
2. `ObsUrl` in the sub-header; the block removed from Settings.
3. Docs: `stream-control-overlay-editor.md` (where the OBS URL lives); this spec's status and results.

## Results

The browser check ran on the overlay editor's harness (the server's own overlay routes over a disposable database, migrated, then dropped; sign-in bypassed), with Vite dev proxied to it and headless Chrome with focus emulation. An overlay was created with the slug `stint-comparison-with-a-very-long-slug-for-testing`:

- 1440 px: the page was 1440 px wide (no horizontal overflow). Beside Save, `OBS URL` over `http://127.0.0.1:5317/o/stint-comparison-with-a-…`, truncated at 317 px, its `title` the whole URL; the Copy URL button's `title` the same. Settings no longer held the URL.
- Copy URL read `Copied`, the clipboard held the whole URL, and the button read `Copy URL` again after 2 s.
- The URL showed from 768 px (`md`) and was hidden at 767 px; at 375 px only Copy URL showed beside Save, and the page stayed 375 px wide.
- No page errors. Screenshots at 1440 and 375.
- The unsaved count (§1b): empty on opening; `1 unsaved change` after an edit, flush with the right end of the panel's header row, and nothing but Save in the sub-header's save bar; still there in Preview; `Saved` after Save. At 375 px it wraps under the view buttons, at the right, and the page stayed 375 px wide.

Tests: frontend 877 in all, 14 new (`LabelledValue` 4, `overlayUrl` 1, `ObsUrl` 7, the page 3), with the Settings test changed to check the URL is gone and the page's save tests reading the count from the editor panel. Main bundle 87.2 kB gzip (87.1 before).

## Deviations

- §1b, moving the unsaved count, was asked for after the first three steps and added before merging.
