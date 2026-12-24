import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, it, vi } from 'vitest';
import {
  EditorView,
  formatDocument,
  inNunjucksTag,
  insertTemplate,
  jumpTo,
  languageKind,
  nunjucksCompletions,
  stateFor,
} from './cm';

/** Completions at the end of `text`, as if typed there. */
function complete(text: string, explicit = false) {
  const state = EditorState.create({ doc: text });
  return nunjucksCompletions(new CompletionContext(state, text.length, explicit));
}

describe('languageKind', () => {
  it.each([
    ['index.njk', 'html'],
    ['partials/row.html', 'html'],
    ['icon.svg', 'html'],
    ['style.css', 'css'],
    ['script.js', 'js'],
    ['module.mjs', 'js'],
    ['data.json', 'js'],
    ['notes.txt', null],
  ])('%s → %s', (path, kind) => {
    expect(languageKind(path)).toBe(kind);
  });
});

describe('inNunjucksTag', () => {
  it.each([
    ['<p>{{ race.', true],
    ['{% for car in ', true],
    ['<p>{{ race.lap }} ', false],
    ['<p>plain', false],
    ['{% if x %}{{ y }}', false],
  ])('%j → %s', (text, inside) => {
    expect(inNunjucksTag(text)).toBe(inside);
  });
});

describe('nunjucksCompletions', () => {
  it('offers data fields inside a tag', () => {
    const result = complete('{{ race');
    expect(result?.options.length).toBeGreaterThan(0);
    expect(result?.from).toBe(3);
  });

  it('offers filters after a pipe', () => {
    const result = complete('{{ race.lap | lap');
    expect(result?.options.map((o) => o.label)).toContain('laptime');
    expect(result?.from).toBe('{{ race.lap | '.length);
  });

  it("offers the app's and Nunjucks' filters from the catalogue, described", () => {
    const options = complete('{{ race.lap | ')?.options ?? [];
    expect(options.map((o) => o.label)).toEqual(
      expect.arrayContaining(['hms', 'round', 'default']),
    );
    expect(options.find((o) => o.label === 'hms')?.info).toContain('01:02:05');
  });

  it('offers nothing outside a tag', () => {
    expect(complete('<p>race')).toBeNull();
  });

  it('offers nothing on an empty word unless asked', () => {
    expect(complete('{{ ')).toBeNull();
    expect(complete('{{ ', true)?.options.length).toBeGreaterThan(0);
  });
});

describe('stateFor', () => {
  it('reports each change with the whole document', () => {
    const onChange = vi.fn();
    const view = new EditorView({
      state: stateFor('a', 'style.css', { onChange, onSave: vi.fn() }),
    });
    view.dispatch({ changes: { from: 1, insert: 'b' } });
    expect(onChange).toHaveBeenCalledWith('ab');
    view.destroy();
  });
});

describe('stateFor read-only', () => {
  it('is editable by default', () => {
    expect(stateFor('a', 'style.css', { onChange: vi.fn(), onSave: vi.fn() }).readOnly).toBe(false);
  });

  it('refuses edits when read-only', () => {
    expect(stateFor('a', 'style.css', { onChange: vi.fn(), onSave: vi.fn() }, true).readOnly).toBe(
      true,
    );
  });

  it('marks the content read-only for assistive technology', () => {
    const view = new EditorView({
      state: stateFor('a', 'style.css', { onChange: vi.fn(), onSave: vi.fn() }, true),
    });
    expect(view.contentDOM.getAttribute('aria-readonly')).toBe('true');
    view.destroy();
  });
});

describe('jumpTo', () => {
  it('puts the cursor at the start of the line, selecting the rest of it', () => {
    const view = new EditorView({
      state: stateFor('one\ntwo\nthree', 'a.css', { onChange: vi.fn(), onSave: vi.fn() }),
    });
    jumpTo(view, 2, null);
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe('two');
    view.destroy();
  });

  it('keeps a line past the end on the last line', () => {
    const view = new EditorView({
      state: stateFor('one\ntwo', 'a.css', { onChange: vi.fn(), onSave: vi.fn() }),
    });
    jumpTo(view, 99, null);
    expect(view.state.doc.lineAt(view.state.selection.main.from).number).toBe(2);
    view.destroy();
  });
});

describe('insertTemplate', () => {
  const ROUND = (inTag: boolean) => (inTag ? ' | round([[2]])' : '{{ [[value]] | round(2) }}');
  const IF = () => '{% if [[condition]] %}[[selection]]{% endif %}';

  function editor(doc: string, anchor: number, head = anchor) {
    const view = new EditorView({
      state: stateFor(doc, 'index.njk', { onChange: vi.fn(), onSave: vi.fn() }),
    });
    view.dispatch({ selection: { anchor, head } });
    return view;
  }
  const selected = (view: EditorView) =>
    view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);

  it('uses the in-tag template inside {{ }}', () => {
    const view = editor('{{ x }}', 4);
    insertTemplate(view, ROUND);
    expect(view.state.doc.toString()).toBe('{{ x | round(2) }}');
    expect(selected(view)).toBe('2');
    view.destroy();
  });

  it('uses the outside template elsewhere, the placeholder selected', () => {
    const view = editor('<p></p>', 3);
    insertTemplate(view, ROUND);
    expect(view.state.doc.toString()).toBe('<p>{{ value | round(2) }}</p>');
    expect(selected(view)).toBe('value');
    view.destroy();
  });

  it('wraps the selected text', () => {
    const view = editor('<p>hi</p>', 0, 9);
    insertTemplate(view, IF);
    expect(view.state.doc.toString()).toBe('{% if condition %}<p>hi</p>{% endif %}');
    expect(selected(view)).toBe('condition');
    view.destroy();
  });

  it('makes one change, so one undo reverts it', () => {
    const onChange = vi.fn();
    const view = new EditorView({
      state: stateFor('<p>hi</p>', 'index.njk', { onChange, onSave: vi.fn() }),
    });
    view.dispatch({ selection: { anchor: 0, head: 9 } });
    insertTemplate(view, IF);
    expect(onChange).toHaveBeenCalledTimes(1);
    view.destroy();
  });
});

describe('keys', () => {
  function editor(doc: string, path: string, readOnly = false) {
    return new EditorView({
      state: stateFor(doc, path, { onChange: vi.fn(), onSave: vi.fn() }, readOnly),
    });
  }
  const press = (view: EditorView, init: KeyboardEventInit) =>
    view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );

  it('indents with Tab and outdents with Shift-Tab', () => {
    const view = editor('a', 'style.css');
    expect(press(view, { key: 'Tab', keyCode: 9 })).toBe(false);
    expect(view.state.doc.toString()).toBe('  a');
    press(view, { key: 'Tab', keyCode: 9, shiftKey: true });
    expect(view.state.doc.toString()).toBe('a');
    view.destroy();
  });

  it('leaves Tab to the browser when read-only', () => {
    const view = editor('a', 'style.css', true);
    expect(press(view, { key: 'Tab', keyCode: 9 })).toBe(true);
    expect(view.state.doc.toString()).toBe('a');
    view.destroy();
  });
});

describe('formatDocument', () => {
  function editor(doc: string, path: string, readOnly = false) {
    const onChange = vi.fn();
    const view = new EditorView({
      state: stateFor(doc, path, { onChange, onSave: vi.fn() }, readOnly),
    });
    return { view, onChange };
  }

  it('re-indents a template in one change, the cursor staying with its text', () => {
    const { view, onChange } = editor('<div>\n<p>hi</p>\n</div>', 'index.njk');
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('hi') } });
    expect(formatDocument(view, 'index.njk')).toBe(true);
    expect(view.state.doc.toString()).toBe('<div>\n  <p>hi</p>\n</div>');
    expect(view.state.sliceDoc(view.state.selection.main.head)).toMatch(/^hi/);
    expect(onChange).toHaveBeenCalledTimes(1);
    view.destroy();
  });

  it('formats a stylesheet, the cursor staying on its line number', () => {
    const { view } = editor('a{color:red}\nb{}', 'style.css');
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    formatDocument(view, 'style.css');
    expect(view.state.doc.toString()).toContain('a {\n  color: red\n}');
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(2);
    view.destroy();
  });

  it.each([
    ['script.js', false],
    ['index.njk', true],
  ])('leaves %s (read-only: %s) alone', (path, readOnly) => {
    const { view } = editor('<div>\n<p></p>\n</div>', path, readOnly);
    expect(formatDocument(view, path)).toBe(false);
    expect(view.state.doc.toString()).toBe('<div>\n<p></p>\n</div>');
    view.destroy();
  });
});
