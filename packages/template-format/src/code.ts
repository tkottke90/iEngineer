/** What the lines inside `<style>` and `<script>` need: brace depth for CSS, multi-line strings for JavaScript. */

import { readTag, skipNunjucks, skipString } from './tokens.js';

export interface StyleLine {
  /** Offset of a line's first character from the start of the block. */
  offset: number;
  depth: number;
  /** The line starts inside a string or comment that began earlier. */
  inside: 'string' | 'comment' | null;
}

export function styleLines(css: string): StyleLine[] {
  const lines: StyleLine[] = [];
  let depth = 0;
  const startLines = (from: number, to: number, inside: 'string' | 'comment') => {
    for (let j = from; j < to; j++) {
      if (css[j] === '\n') lines.push({ offset: j + 1, depth, inside });
    }
  };
  const lineStart = (offset: number) => {
    const rest = css.slice(offset).trimStart();
    const closes = rest.startsWith('}') || /^\{%-?\s*(end\w+|else|elif)\b/.test(rest) ? 1 : 0;
    lines.push({ offset, depth: Math.max(0, depth - closes), inside: null });
  };
  lineStart(0);
  for (let i = 0; i < css.length; i++) {
    const nunjucks = skipNunjucks(css, i);
    if (nunjucks > i) {
      if (css[i + 1] === '%') {
        const { name } = readTag(css, i, nunjucks);
        if (/^(if|for|block|macro|call|filter|raw|verbatim)$/.test(name)) depth++;
        else if (name.startsWith('end')) depth = Math.max(0, depth - 1);
      }
      startLines(i, nunjucks, 'comment');
      i = nunjucks - 1;
    } else if (css.startsWith('/*', i)) {
      const at = css.indexOf('*/', i + 2);
      const end = at < 0 ? css.length : at + 2;
      startLines(i, end, 'comment');
      i = end - 1;
    } else if (css[i] === '"' || css[i] === "'") {
      const end = skipString(css, i);
      startLines(i, end, 'string');
      i = end - 1;
    } else if (css[i] === '{') depth++;
    else if (css[i] === '}') depth = Math.max(0, depth - 1);
    else if (css[i] === '\n') lineStart(i + 1);
  }
  return lines;
}

/** Offsets of line starts inside a multi-line JavaScript string or template literal, which must not move. */
export function literalLineStarts(js: string): Set<number> {
  const frozen = new Set<number>();
  /** Brace depth of each `${…}` being read, innermost last. */
  const substitutions: number[] = [];
  let previous = '';

  const freeze = (from: number, to: number) => {
    for (let j = from; j < to; j++) if (js[j] === '\n') frozen.add(j + 1);
  };
  /** Reads template text from `i`; returns the index of its closing backtick or `${`'s brace. */
  const template = (i: number): number => {
    for (let j = i; j < js.length; j++) {
      if (js[j] === '\\') {
        if (js[j + 1] === '\n') frozen.add(j + 2);
        j++;
      } else if (js[j] === '`') return j;
      else if (js.startsWith('${', j)) {
        substitutions.push(0);
        return j + 1;
      } else if (js[j] === '\n') frozen.add(j + 1);
    }
    return js.length;
  };

  for (let i = 0; i < js.length; i++) {
    const c = js[i];
    if (/\s/.test(c)) continue;
    const nunjucks = skipNunjucks(js, i);
    if (nunjucks > i) i = nunjucks - 1;
    else if (js.startsWith('//', i)) {
      const at = js.indexOf('\n', i);
      i = at < 0 ? js.length : at;
      continue;
    } else if (js.startsWith('/*', i)) {
      const at = js.indexOf('*/', i + 2);
      i = at < 0 ? js.length : at + 1;
      continue;
    } else if (c === '"' || c === "'") {
      const end = skipString(js, i);
      freeze(i, end);
      i = end - 1;
    } else if (c === '`') i = template(i + 1);
    else if (c === '/' && /^$|[(,=:[!&|?{};+\-*%<>~^]|\breturn$/.test(previous)) {
      // A regular expression, which may hold quotes or backticks.
      for (let inClass = false, j = i + 1; j < js.length && js[j] !== '\n'; j++) {
        if (js[j] === '\\') j++;
        else if (js[j] === '[') inClass = true;
        else if (js[j] === ']') inClass = false;
        else if (js[j] === '/' && !inClass) {
          i = j;
          break;
        }
      }
    } else if (c === '{' && substitutions.length) substitutions[substitutions.length - 1]++;
    else if (c === '}' && substitutions.length) {
      if (substitutions[substitutions.length - 1] === 0) {
        substitutions.pop();
        i = template(i + 1);
      } else substitutions[substitutions.length - 1]--;
    }
    previous = /[\w$]/.test(c) ? (/[\w$]/.test(js[i - 1] ?? '') ? previous + c : c) : c;
  }
  return frozen;
}
