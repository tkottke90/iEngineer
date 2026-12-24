// CodeMirror 6 for the overlay editor, ported from apps/hub-server/src/overlays/ui/cm.ts. Loaded with a dynamic import
// (code-editor.tsx), so only the editor page downloads it (Docs/Specs/stream-control-overlay-editor.md).
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { formatCss, formatTemplate } from '@iracing-engineer/template-format';
import { OVERLAY_FIELDS, OVERLAY_UTILITIES } from '@iracing-engineer/types';
import { basicSetup } from 'codemirror';
import { formatKind } from './format-kind';
import { expandTemplate } from './template';

export { EditorState, EditorView };

/** Every filter, the app's and Nunjucks', for completion after `|`. */
const FILTER_OPTIONS = OVERLAY_UTILITIES.filter(
  (u) => u.group === 'app-filters' || u.group === 'filters',
).map((u) => ({
  label: u.name,
  type: 'function',
  detail: u.signature === u.name ? undefined : u.signature,
  info: `${u.description} ${u.example}`,
}));

/** Catalogue paths usable directly in an expression (array items are reached through loops). */
const FIELD_OPTIONS = OVERLAY_FIELDS.filter((f) => !f.path.includes('[]')).map((f) => ({
  label: f.path,
  type: f.type === 'object' ? 'namespace' : f.type === 'array' ? 'variable' : 'property',
  detail: f.type + (f.nullable ? ' | null' : ''),
  info: f.description,
}));

/** The chart functions, offered beside the fields. */
const CHART_OPTIONS = OVERLAY_UTILITIES.filter((u) => u.group === 'charts').map((u) => ({
  label: u.name,
  type: 'function',
  detail: u.signature,
  info: `${u.description} ${u.example}`,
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
      options: FILTER_OPTIONS,
    };
  }
  const word = ctx.matchBefore(/[\w.]*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  return { from: word.from, options: [...FIELD_OPTIONS, ...CHART_OPTIONS], validFor: /^[\w.]*$/ };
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
    '&': {
      height: '100%',
      fontSize: '13px',
      backgroundColor: 'var(--color-void)',
      color: 'var(--color-text)',
    },
    '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
    '.cm-gutters': {
      backgroundColor: 'var(--color-surface)',
      color: 'var(--color-text-muted)',
      borderRight: '1px solid var(--color-border-lo)',
    },
    '.cm-activeLine, .cm-activeLineGutter': {
      backgroundColor: 'color-mix(in srgb, var(--color-surface-alt) 60%, transparent)',
    },
    '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--color-brand-500)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'color-mix(in srgb, var(--color-brand-500) 30%, transparent)',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--color-surface)',
      border: '1px solid var(--color-border)',
    },
  },
  { dark: true },
);

export interface EditorHandlers {
  onChange: (doc: string) => void;
  onSave: () => void;
}

/**
 * A file's editor state: its language, the app's theme, Tab to indent, Shift-Alt-F to format, Mod-S to save, and
 * changes reported. Read-only refuses edits but
 * keeps the cursor and selection, so a viewer can still find and copy text.
 */
export function stateFor(
  doc: string,
  path: string,
  handlers: EditorHandlers,
  readOnly = false,
): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      ...(readOnly
        ? [
            EditorState.readOnly.of(true),
            EditorView.contentAttributes.of({ 'aria-readonly': 'true' }),
          ]
        : []),
      basicSetup,
      languageFor(path),
      theme,
      keymap.of([
        // Esc then Tab still moves focus out of the editor.
        indentWithTab,
        { key: 'Shift-Alt-f', preventDefault: true, run: (view) => formatDocument(view, path) },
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

/** Formats the whole file as one change (one undo), the cursor staying on its line. */
export function formatDocument(view: EditorView, path: string): boolean {
  const kind = formatKind(path);
  if (!kind || view.state.readOnly) return false;
  const { doc, selection } = view.state;
  const before = doc.toString();
  const after = (kind === 'css' ? formatCss : formatTemplate)(before);
  if (after === before) return true;
  const lines = after.split('\n');
  if (lines.length === doc.lines) {
    // Line by line, so the cursor and selection stay with their text.
    view.dispatch({
      changes: lines.flatMap((insert, i) => {
        const line = doc.line(i + 1);
        if (line.text === insert) return [];
        const indent = (s: string) => /^[ \t]*/.exec(s)![0].length;
        // A template's lines differ only in their indentation.
        return kind === 'template'
          ? [
              {
                from: line.from,
                to: line.from + indent(line.text),
                insert: insert.slice(0, indent(insert)),
              },
            ]
          : [{ from: line.from, to: line.to, insert }];
      }),
      userEvent: 'format',
    });
  } else {
    const number = doc.lineAt(selection.main.head).number;
    const offset = lines.slice(0, number - 1).reduce((n, l) => n + l.length + 1, 0);
    view.dispatch({
      changes: { from: 0, to: doc.length, insert: after },
      selection: { anchor: Math.min(offset, after.length) },
      scrollIntoView: true,
      userEvent: 'format',
    });
  }
  return true;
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

/**
 * Inserts a Utility entry at the cursor in one change (one undo): `choose` gets whether the cursor is inside a
 * Nunjucks tag and returns the template; its first placeholder ends up selected.
 */
export function insertTemplate(view: EditorView, choose: (inTag: boolean) => string): void {
  const { from, to } = view.state.selection.main;
  const before = view.state.sliceDoc(Math.max(0, from - 400), from);
  const { text, select } = expandTemplate(
    choose(inNunjucksTag(before)),
    view.state.sliceDoc(from, to),
    before,
  );
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + select[0], head: from + select[1] },
    scrollIntoView: true,
  });
  view.focus();
}
