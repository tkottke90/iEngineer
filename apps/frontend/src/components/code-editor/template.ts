// Expands the Utility tab's insert templates (Docs/Specs/stream-control-overlay-utilities.md §2): `[[name]]` marks a
// placeholder, `[[selection]]` the selected text.

export interface Expanded {
  text: string;
  /** What to select afterwards, as offsets into `text`; equal for a bare cursor. */
  select: [number, number];
}

const MARK = /\[\[(.*?)\]\]/g;

/**
 * The text to insert and what to select: the first placeholder (typing replaces it), else the empty line left for a
 * missing selection, else the end. A leading space is dropped when `before` (the text before the cursor) ends in one.
 */
export function expandTemplate(template: string, selection: string, before = ''): Expanded {
  const source = template.startsWith(' ') && /\s$/.test(before) ? template.slice(1) : template;
  let text = '';
  let placeholder: [number, number] | null = null;
  let emptyLine: number | null = null;
  let last = 0;
  // Markers are read from the template only, so a selection holding `[[` is inserted as it is.
  for (const m of source.matchAll(MARK)) {
    text += source.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[1] === 'selection') {
      // Between two tags, no selection leaves an empty line to type on.
      const betweenTags = selection === '' && text.endsWith('%}') && source.startsWith('{%', last);
      if (betweenTags) emptyLine = text.length + 1;
      text += betweenTags ? '\n\n' : selection;
    } else {
      placeholder ??= [text.length, text.length + m[1].length];
      text += m[1];
    }
  }
  text += source.slice(last);
  const end = emptyLine ?? text.length;
  return { text, select: placeholder ?? [end, end] };
}
