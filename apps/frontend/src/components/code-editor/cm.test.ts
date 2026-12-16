import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, it, vi } from 'vitest';
import { EditorView, inNunjucksTag, jumpTo, languageKind, nunjucksCompletions, stateFor } from './cm';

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
    const view = new EditorView({ state: stateFor('a', 'style.css', { onChange, onSave: vi.fn() }) });
    view.dispatch({ changes: { from: 1, insert: 'b' } });
    expect(onChange).toHaveBeenCalledWith('ab');
    view.destroy();
  });
});

describe('jumpTo', () => {
  it('puts the cursor at the start of the line, selecting the rest of it', () => {
    const view = new EditorView({ state: stateFor('one\ntwo\nthree', 'a.css', { onChange: vi.fn(), onSave: vi.fn() }) });
    jumpTo(view, 2, null);
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe('two');
    view.destroy();
  });

  it('keeps a line past the end on the last line', () => {
    const view = new EditorView({ state: stateFor('one\ntwo', 'a.css', { onChange: vi.fn(), onSave: vi.fn() }) });
    jumpTo(view, 99, null);
    expect(view.state.doc.lineAt(view.state.selection.main.from).number).toBe(2);
    view.destroy();
  });
});
