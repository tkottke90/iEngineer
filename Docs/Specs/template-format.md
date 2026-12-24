# Code editor: Tab indentation and template formatting

Status: approved.

## Why

In the web app's code editor (overlays and styles), Tab moves focus away instead of indenting, and hand edits leave templates unevenly indented. The goal is consistent, readable templates.

## Goals

- Tab indents and Shift-Tab outdents. Esc then Tab still leaves the editor.
- The user can format `.njk`, `.html` and `.css` files on demand.

## Non-goals

- Format on save.
- Rewrapping, re-spacing or reordering markup in `.njk` / `.html`.
- Formatting `.js`, `.json` or `.svg` files.

It has failed if formatting ever changes what an overlay renders, apart from indentation whitespace.

## Approaches

| Approach                                        | Trade-off                                                                                                                                           |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Own re-indenter, a library for CSS (chosen)** | Touches only leading whitespace in templates. We maintain it.                                                                                       |
| js-beautify for everything                      | Broke `{{ }}` inside `<style>`; skips `macro`, `call`, `set` blocks.                                                                                |
| Prettier with a Nunjucks or Jinja plugin        | The Jinja plugin fails on `{{ }}` in `<style>`. Poliklot's Nunjucks plugin (0.2.4) left an `{% if %}` body unindented. Both rewrite markup heavily. |

## Package

A new workspace, `packages/template-format` (`@iracing-engineer/template-format`): TypeScript, no DOM, built to `dist/` by `npm run build:packages`, tested on its own. The web app depends on it and loads it in the editor's lazy chunk.

It exposes one function per file kind: `formatTemplate(text)` and `formatCss(text)`, both returning the new text. The web app decides which applies (`format-kind.ts`), so showing the button does not load the package.

The server's image must copy the new package (`apps/server/Dockerfile`), or the release build fails.

## Template re-indenter

- Only leading whitespace changes. A test asserts this on every fixture: the lines match once leading whitespace is removed.
- Two spaces per level.
- Depth follows HTML elements (void elements and optional end tags included) and Nunjucks blocks: `if`, `for`, `asyncEach`, `asyncAll`, `block`, `macro`, `call`, `filter`, block `set`, `raw`, `verbatim`. `elif` and `else` sit at their opening tag's level.
- Branches that each open the same element (`{% if %}<div a>{% else %}<div b>{% endif %}`) count it once.
- Left exactly as written: the contents of `<pre>`, `<textarea>`, `raw` and `verbatim`, and the continuation lines of multi-line attribute values and strings.
- `<style>`: re-indented by brace depth.
- `<script>`: the block is shifted to its place as a whole; its internal indentation is kept. Indenting JavaScript correctly needs a real parser. Lines inside a multi-line template literal do not move.
- Unbalanced markup never throws. Depth does not go below zero.
- Formatting twice gives the same result as once.

## CSS files

`formatCss` uses js-beautify's CSS formatter (2 spaces). CSS files are served raw, so they contain no Nunjucks.

## Editor

- Tab: CodeMirror's `indentWithTab`, with `@codemirror/commands` as a direct dependency.
- A **Format** button in the header of both editor panels, and Shift-Alt-F. Shown for `.njk`, `.html` and `.css`; disabled when read-only.
- A format is one undo step, keeps the cursor on its line, and marks the file unsaved as a typed edit does.

## Left to the implementer

The re-indenter's internal tokenizer, test fixtures and file layout.
