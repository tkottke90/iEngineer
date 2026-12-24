/**
 * Re-indents a Nunjucks / HTML template. Only the whitespace at the start of a line ever changes, so a construct this
 * does not understand ends up oddly indented, never broken.
 */

import { literalLineStarts, styleLines } from './code.js';
import {
  branch,
  closeBlock,
  closeElement,
  type Frame,
  impliedClose,
  level,
  openBlock,
  openElement,
  opensBlock,
} from './depth.js';
import { readStartTag, type Token, tokenize } from './tokens.js';

const UNIT = 2;

/** What happens to one line's leading whitespace. `undefined` leaves the line as written. */
type Plan = number | undefined;

const columns = (line: string): number =>
  /^[ \t]*/.exec(line)![0].replace(/\t/g, ' '.repeat(UNIT)).length;

export function formatTemplate(source: string): string {
  const lines = source.split('\n');
  const starts: number[] = [];
  lines.reduce((offset, line) => (starts.push(offset), offset + line.length + 1), 0);
  /** The first non-whitespace offset of each line. */
  const firsts = lines.map((line, i) => starts[i] + /^[ \t]*/.exec(line)![0].length);
  const lineOf = (offset: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low;
  };

  const plan: Plan[] = lines.map(() => undefined);
  /** Lines something has already decided about. */
  const done = lines.map(() => false);
  const decide = (line: number, columnsWanted: Plan) => {
    if (done[line]) return;
    done[line] = true;
    plan[line] = columnsWanted;
  };
  const stack: Frame[] = [];

  /** Indents the text lines that start before `offset`, at the current depth. */
  let next = 0;
  const textUpTo = (offset: number) => {
    for (; next < lines.length && firsts[next] < offset; next++) {
      decide(next, level(stack) * UNIT);
    }
  };
  /** Moves a token's later lines by as much as its first line moved. */
  const carry = (first: number, last: number) => {
    const base = plan[first];
    const delta = base === undefined ? 0 : base - columns(lines[first]);
    for (let i = first + 1; i <= last; i++) {
      decide(i, base === undefined ? undefined : Math.max(0, columns(lines[i]) + delta));
    }
  };

  const startTag = (token: Token, first: number, last: number) => {
    const base = level(stack);
    const { quoted } = readStartTag(source, token.start);
    let inner = 0;
    for (let i = first + 1; i <= last; i++) {
      const offset = firsts[i];
      if (quoted.some(([from, to]) => starts[i] > from && starts[i] <= to)) {
        decide(i, undefined);
        continue;
      }
      const rest = source.slice(offset, token.end);
      const closing = /^\{%-?\s*(end\w+|else|elif)\b/.exec(rest);
      const depth = closing ? Math.max(0, inner - 1) : inner;
      const end = /^\/?>/.test(rest);
      decide(i, (base + (end ? 0 : 1 + depth)) * UNIT);
      for (const tag of lines[i].matchAll(/\{%-?\s*(\w+)/g)) {
        if (tag[1] === 'if' || tag[1] === 'for') inner++;
        else if (tag[1] === 'endif' || tag[1] === 'endfor') inner = Math.max(0, inner - 1);
      }
    }
  };

  const raw = (token: Token & { kind: 'raw' }, openedOn: number) => {
    const first = lineOf(token.start) + 1;
    // The line holding the end tag: it starts inside the block, or at the tag itself.
    const last = lineOf(token.end);
    const endsAlone = firsts[last] === token.end;
    const body = source.slice(token.start, token.end);
    if (token.element === 'pre' || token.element === 'textarea') {
      for (let i = first; i <= last; i++) decide(i, undefined);
      return;
    }
    const content: number[] = [];
    for (let i = first; i <= (endsAlone ? last - 1 : last); i++) content.push(i);
    const base = openedOn * UNIT;
    if (token.element === 'style') {
      const depths = new Map(styleLines(body).map((l) => [l.offset + token.start, l]));
      for (const i of content) {
        const line = depths.get(starts[i]);
        decide(i, !line || line.inside ? undefined : base + line.depth * UNIT);
      }
      return;
    }
    const frozen = literalLineStarts(body);
    const movable = content.filter((i) => !frozen.has(starts[i] - token.start));
    const indents = movable.filter((i) => lines[i].trim() !== '').map((i) => columns(lines[i]));
    const delta = base - Math.min(...indents);
    for (const i of content) {
      decide(
        i,
        movable.includes(i) && indents.length ? Math.max(0, columns(lines[i]) + delta) : undefined,
      );
    }
  };

  let openedOn = 0;
  for (const token of tokenize(source)) {
    textUpTo(token.start);
    const first = lineOf(token.start);
    const last = lineOf(Math.max(token.start, token.end - 1));
    const leads = firsts[first] === token.start;
    if (token.kind === 'raw') {
      raw(token, openedOn);
      while (next < lines.length && firsts[next] < token.end) next++;
      continue;
    }

    let at: number | undefined;
    if (token.kind === 'open') {
      impliedClose(stack, token.name);
      at = level(stack);
      openedOn = level(stack) + 1;
    } else if (token.kind === 'close') {
      closeElement(stack, token.name);
    } else if (token.kind === 'tag') {
      if (token.name === 'else' || token.name === 'elif') at = branch(stack);
      else if (token.name.startsWith('end')) at = closeBlock(stack, token.name.slice(3));
    }
    if (leads) {
      decide(first, (at ?? level(stack)) * UNIT);
      next = Math.max(next, first + 1);
    }

    if (token.kind === 'open') {
      startTag(token, first, last);
      if (!token.selfClosing) openElement(stack, token.name, first);
    } else {
      // A token that starts mid-line leaves its line to the text before it.
      textUpTo(token.start + 1);
      carry(first, last);
    }
    if (token.kind === 'tag' && opensBlock(token.name, token.body)) {
      openBlock(stack, token.name, first);
    }
    while (next < lines.length && firsts[next] < token.end) next++;
  }
  textUpTo(source.length + 1);

  // Inside {% raw %} and {% verbatim %}, whitespace is output as written.
  for (const match of source.matchAll(
    /\{%-?\s*(raw|verbatim)\s*-?%\}([\s\S]*?)\{%-?\s*end\1\s*-?%\}/g,
  )) {
    const from = match.index;
    const to = from + match[0].length;
    for (let i = lineOf(from) + 1; i <= lineOf(to - 1); i++) plan[i] = undefined;
  }

  return lines
    .map((line, i) => {
      const wanted = plan[i];
      if (wanted === undefined) return line;
      const text = line.replace(/^[ \t]+/, '');
      if (text === '' || text === '\r') return text;
      return ' '.repeat(wanted) + text;
    })
    .join('\n');
}
