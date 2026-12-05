// CodeMirror 6 setup for the overlay editor. Loaded with a dynamic import so
// the race-control dashboard bundle doesn't carry the editor.
import { basicSetup } from 'codemirror';
import { EditorView, keymap } from '@codemirror/view';
import { EditorState, type Extension } from '@codemirror/state';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { OVERLAY_FIELDS } from '@iracing-engineer/types';

export { EditorView, EditorState };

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

/** Catalogue paths usable directly in an expression (array items are reached via loops). */
const FIELD_OPTIONS = OVERLAY_FIELDS.filter((f) => !f.path.includes('[]')).map((f) => ({
  label: f.path,
  type: f.type === 'object' ? 'namespace' : f.type === 'array' ? 'variable' : 'property',
  detail: f.type + (f.nullable ? ' | null' : ''),
  info: f.description,
}));

/** Inside `{{ … }}` or `{% … %}`? */
function inNunjucksTag(text: string): boolean {
  const open = Math.max(text.lastIndexOf('{{'), text.lastIndexOf('{%'));
  const close = Math.max(text.lastIndexOf('}}'), text.lastIndexOf('%}'));
  return open > close;
}

function nunjucksCompletions(ctx: CompletionContext): CompletionResult | null {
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

export function languageFor(path: string): Extension {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'css') return css();
  if (ext === 'js' || ext === 'mjs' || ext === 'json') return javascript();
  if (ext === 'njk' || ext === 'html' || ext === 'svg') {
    return [html(), autocompletion({ override: [nunjucksCompletions] })];
  }
  return [];
}

export interface CreateEditorOptions {
  parent: HTMLElement;
  doc: string;
  path: string;
  onChange: (doc: string) => void;
  onSave: () => void;
}

export function createEditor(o: CreateEditorOptions): EditorView {
  return new EditorView({
    parent: o.parent,
    state: EditorState.create({
      doc: o.doc,
      extensions: [
        basicSetup,
        languageFor(o.path),
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              o.onSave();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) o.onChange(u.state.doc.toString());
        }),
        EditorView.theme({
          '&': { height: '100%', fontSize: '13px' },
          '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
        }),
      ],
    }),
  });
}

/** Move the cursor to a 1-based line/column and scroll it into view. */
export function jumpTo(view: EditorView, line: number, column: number | null): void {
  const l = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
  const pos = Math.min(l.to, l.from + Math.max(0, (column ?? 1) - 1));
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  view.focus();
}

/** Insert text at the cursor (used by the field reference). */
export function insertAtCursor(view: EditorView, text: string): void {
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
  view.focus();
}
