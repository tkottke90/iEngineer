// CodeMirror 6 for the overlay editor, ported from apps/hub-server/src/overlays/ui/cm.ts. Loaded with a dynamic import
// (code-editor.tsx), so only the editor page downloads it (Docs/Specs/stream-control-overlay-editor.md).
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { OVERLAY_FIELDS } from '@iracing-engineer/types';
import { basicSetup } from 'codemirror';

export { EditorState, EditorView };

/** The overlay template filters (apps/server/src/entities/overlays/browser/filters.js), for completion. */
const FILTERS = [
  ['laptime', '92.345 → "1:32.345"'],
  ['duration', '3725 → "1:02:05"'],
  ['gap', '1.234 → "+1.2"'],
  ['fixed', '3.4123 → "3.41"'],
  ['ordinal', '1 → "1st"'],
  ['pos', '1 → "P1"'],
  ['initials', '"Jane Driver" → "J. Driver"'],
  ['default', 'fallback for null, e.g. default("—")'],
  ['upper', 'UPPERCASE'],
  ['round', 'round(1)'],
] as const;

/** Catalogue paths usable directly in an expression (array items are reached through loops). */
const FIELD_OPTIONS = OVERLAY_FIELDS.filter((f) => !f.path.includes('[]')).map((f) => ({
  label: f.path,
  type: f.type === 'object' ? 'namespace' : f.type === 'array' ? 'variable' : 'property',
  detail: f.type + (f.nullable ? ' | null' : ''),
  info: f.description,
}));

/** Whether the text ends inside `{{ … }}` or `{% … %}`. */
export function inNunjucksTag(text: string): boolean {
  const open = Math.max(text.lastIndexOf('{{'), text.lastIndexOf('{%'));
  const close = Math.max(text.lastIndexOf('}}'), text.lastIndexOf('%}'));
  return open > close;
}

/** Data field names inside a tag, filter names after `|`. */
export function nunjucksCompletions(ctx: CompletionContext): CompletionResult | null {
  const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 400), ctx.pos);
  if (!inNunjucksTag(before)) return null;
  const filter = ctx.matchBefore(/\|\s*\w*/);
  if (filter) {
    return {
      from: filter.from + filter.text.indexOf(filter.text.replace(/^\|\s*/, '')),
      options: FILTERS.map(([label, info]) => ({ label, type: 'function', info })),
    };
  }
  const word = ctx.matchBefore(/[\w.]*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  return { from: word.from, options: FIELD_OPTIONS, validFor: /^[\w.]*$/ };
}

export type LanguageKind = 'html' | 'css' | 'js' | null;

export function languageKind(path: string): LanguageKind {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'css') return 'css';
  if (ext === 'js' || ext === 'mjs' || ext === 'json') return 'js';
  if (ext === 'njk' || ext === 'html' || ext === 'svg') return 'html';
  return null;
}

function languageFor(path: string): Extension {
  switch (languageKind(path)) {
    case 'css':
      return css();
    case 'js':
      return javascript();
    case 'html':
      return [html(), autocompletion({ override: [nunjucksCompletions] })];
    default:
      return [];
  }
}

// The app's theme tokens, so the editor sits in its panel like the rest of the page.
const theme = EditorView.theme(
  {
    '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--color-void)', color: 'var(--color-text)' },
    '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
    '.cm-gutters': {
      backgroundColor: 'var(--color-surface)',
      color: 'var(--color-text-muted)',
      borderRight: '1px solid var(--color-border-lo)',
    },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--color-surface-alt) 60%, transparent)' },
    '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--color-brand-500)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'color-mix(in srgb, var(--color-brand-500) 30%, transparent)',
    },
    '.cm-tooltip': { backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' },
  },
  { dark: true },
);

export interface EditorHandlers {
  onChange: (doc: string) => void;
  onSave: () => void;
}

/** A file's editor state: its language, the app's theme, Mod-S to save, and changes reported. */
export function stateFor(doc: string, path: string, handlers: EditorHandlers): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      basicSetup,
      languageFor(path),
      theme,
      keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            handlers.onSave();
            return true;
          },
        },
      ]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) handlers.onChange(u.state.doc.toString());
      }),
    ],
  });
}

/** Moves the cursor to a 1-based line and column, selects that line's start, and scrolls it into view. */
export function jumpTo(view: EditorView, line: number, column: number | null): void {
  const l = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
  const pos = Math.min(l.to, l.from + Math.max(0, (column ?? 1) - 1));
  view.dispatch({ selection: { anchor: pos, head: l.to }, scrollIntoView: true });
  view.focus();
}

/** Inserts text at the cursor (the references in 3b). */
export function insertAtCursor(view: EditorView, text: string): void {
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
  view.focus();
}
