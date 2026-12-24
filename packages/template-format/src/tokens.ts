/** A span of the template that matters for indentation; everything between spans is text. */
export type Token =
  | { kind: 'open'; start: number; end: number; name: string; selfClosing: boolean }
  | { kind: 'close'; start: number; end: number; name: string }
  | { kind: 'tag'; start: number; end: number; name: string; body: string }
  | { kind: 'other'; start: number; end: number }
  | { kind: 'raw'; start: number; end: number; element: 'script' | 'style' | 'pre' | 'textarea' };

const NUNJUCKS_CLOSE: Record<string, string> = { '{{': '}}', '{%': '%}', '{#': '#}' };

/** The index after the string whose quote is at `i`; the end of the text when it never closes. */
export function skipString(s: string, i: number): number {
  const quote = s[i];
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === quote) return j + 1;
  }
  return s.length;
}

/** The index after the Nunjucks construct at `i`, or `i` when there is none. Delimiters in strings do not end it. */
export function skipNunjucks(s: string, i: number): number {
  const close = s[i] === '{' ? NUNJUCKS_CLOSE[s.slice(i, i + 2)] : undefined;
  if (!close) return i;
  if (close === '#}') {
    const end = s.indexOf(close, i + 2);
    return end < 0 ? s.length : end + 2;
  }
  for (let j = i + 2; j < s.length; j++) {
    if (s[j] === '"' || s[j] === "'") j = skipString(s, j) - 1;
    else if (s.startsWith(close, j)) return j + 2;
  }
  return s.length;
}

/** `{% name body %}` without its delimiters and whitespace control. */
export function readTag(s: string, start: number, end: number): { name: string; body: string } {
  const inner = s
    .slice(start + 2, end - 2)
    .replace(/^-|-$/g, '')
    .trim();
  const name = /^\w*/.exec(inner)![0];
  return { name, body: inner.slice(name.length) };
}

/** The end of a start tag, with the ranges of its quoted attribute values. */
export function readStartTag(s: string, i: number): { end: number; quoted: [number, number][] } {
  const quoted: [number, number][] = [];
  for (let j = i + 1; j < s.length; j++) {
    const after = skipNunjucks(s, j);
    if (after > j) j = after - 1;
    else if (s[j] === '"' || s[j] === "'") {
      let k = j + 1;
      while (k < s.length && s[k] !== s[j]) {
        const n = skipNunjucks(s, k);
        k = n > k ? n : k + 1;
      }
      quoted.push([j, k]);
      j = k;
    } else if (s[j] === '>') return { end: j + 1, quoted };
  }
  return { end: s.length, quoted };
}

const RAW_ELEMENTS = new Set(['script', 'style', 'pre', 'textarea']);

export function tokenize(s: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const nunjucks = skipNunjucks(s, i);
    if (nunjucks > i) {
      if (s[i + 1] !== '%') tokens.push({ kind: 'other', start: i, end: nunjucks });
      else {
        const tag = readTag(s, i, nunjucks);
        tokens.push({ kind: 'tag', start: i, end: nunjucks, ...tag });
        if (tag.name === 'raw' || tag.name === 'verbatim') {
          const close = new RegExp(`\\{%-?\\s*end${tag.name}\\s*-?%\\}`, 'g');
          close.lastIndex = nunjucks;
          i = close.exec(s)?.index ?? s.length;
          continue;
        }
      }
      i = nunjucks;
      continue;
    }
    if (s[i] !== '<') {
      i++;
      continue;
    }
    if (s.startsWith('<!--', i)) {
      const at = s.indexOf('-->', i + 4);
      const end = at < 0 ? s.length : at + 3;
      tokens.push({ kind: 'other', start: i, end });
      i = end;
      continue;
    }
    const match = /^<(\/?)([A-Za-z][\w:-]*)/.exec(s.slice(i, i + 80));
    if (!match) {
      i++;
      continue;
    }
    const name = match[2].toLowerCase();
    const { end } = readStartTag(s, i);
    if (match[1]) {
      tokens.push({ kind: 'close', start: i, end, name });
    } else {
      const selfClosing = s[end - 2] === '/';
      tokens.push({ kind: 'open', start: i, end, name, selfClosing });
      if (RAW_ELEMENTS.has(name) && !selfClosing) {
        const close = new RegExp(`</${name}(?![\\w-])`, 'gi');
        close.lastIndex = end;
        const stop = close.exec(s)?.index ?? s.length;
        tokens.push({
          kind: 'raw',
          start: end,
          end: stop,
          element: name as 'script' | 'style' | 'pre' | 'textarea',
        });
        i = stop;
        continue;
      }
    }
    i = end;
  }
  return tokens;
}
