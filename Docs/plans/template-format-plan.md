# Plan: Tab indentation and template formatting

Design: `Docs/Specs/template-format.md`.

1. `packages/template-format`: `formatTemplate`, `formatCss`, `formatterFor(path)`, with tests (whitespace-only and idempotence on every fixture, including the seed overlays).
2. Editor: `indentWithTab`; `formatDocument` in `cm.ts` with Shift-Alt-F; a Format button in both editor panels.
3. Wiring: web app dependency, `apps/server/Dockerfile`, lockfile, `AGENTS.md`.
4. Gates: build, typecheck, lint, tests; try the editor in a real browser.
