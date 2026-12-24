/** The open elements and Nunjucks blocks around a point in a template. */

export type Frame =
  | { kind: 'element'; name: string; line: number }
  | {
      kind: 'block';
      name: string;
      line: number;
      /** The stack just inside the block, which every `elif` / `else` branch starts from. */
      entry: Frame[];
      /** The stack at the end of the first branch, which the block's end continues from. */
      first?: Frame[];
    };

const VOID = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' '),
);

const BLOCKS = new Set(
  'if ifAsync for asyncEach asyncAll block macro call filter raw verbatim set'.split(' '),
);

const BLOCK_LEVEL = (
  'address article aside blockquote details div dl fieldset figcaption figure footer form ' +
  'h1 h2 h3 h4 h5 h6 header hr main menu nav ol p pre section table ul'
).split(' ');

/** For a start tag: the open elements it ends, and the containers it does not reach past. */
const IMPLIED: Record<string, { ends: string[]; within: string[] }> = {
  li: { ends: ['li'], within: ['ul', 'ol', 'menu'] },
  dt: { ends: ['dt', 'dd'], within: ['dl'] },
  dd: { ends: ['dt', 'dd'], within: ['dl'] },
  option: { ends: ['option'], within: ['select', 'optgroup', 'datalist'] },
  optgroup: { ends: ['option', 'optgroup'], within: ['select'] },
  tr: { ends: ['tr', 'td', 'th'], within: ['table', 'thead', 'tbody', 'tfoot'] },
  td: { ends: ['td', 'th'], within: ['tr', 'table'] },
  th: { ends: ['td', 'th'], within: ['tr', 'table'] },
  thead: { ends: ['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'], within: ['table'] },
  tbody: { ends: ['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'], within: ['table'] },
  tfoot: { ends: ['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'], within: ['table'] },
};
for (const name of BLOCK_LEVEL) IMPLIED[name] ??= { ends: ['p'], within: [] };

const OPTIONAL_END = new Set('li dt dd option optgroup tr td th thead tbody tfoot p'.split(' '));

/** Elements opened on one line indent their content once. */
export const level = (stack: Frame[]): number => new Set(stack.map((f) => f.line)).size;

export function impliedClose(stack: Frame[], name: string): void {
  const rule = IMPLIED[name];
  if (!rule) return;
  for (let top = stack.at(-1); top?.kind === 'element'; top = stack.at(-1)) {
    if (rule.within.includes(top.name) || !rule.ends.includes(top.name)) return;
    stack.pop();
  }
}

export function openElement(stack: Frame[], name: string, line: number): void {
  if (!VOID.has(name)) stack.push({ kind: 'element', name, line });
}

/** Ends the nearest element of that name and any left open inside it. Blocks stay. */
export function closeElement(stack: Frame[], name: string): void {
  const at = stack.findLastIndex((f) => f.kind === 'element' && f.name === name);
  if (at < 0) return;
  const blocks = stack.splice(at).filter((f) => f.kind === 'block');
  stack.push(...blocks);
}

/** `{% set x %}…{% endset %}` is a block; `{% set x = 1 %}` is not. */
export function opensBlock(name: string, body: string): boolean {
  if (!BLOCKS.has(name)) return false;
  return name !== 'set' || !body.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '').includes('=');
}

export function openBlock(stack: Frame[], name: string, line: number): void {
  const frame: Frame = { kind: 'block', name, line, entry: [] };
  stack.push(frame);
  frame.entry = [...stack];
}

const lastBlock = (stack: Frame[]): number => stack.findLastIndex((f) => f.kind === 'block');

/** `elif` / `else`: the next branch starts where the first did. Returns the level of the tag itself. */
export function branch(stack: Frame[]): number {
  const at = lastBlock(stack);
  const block = stack[at];
  if (block?.kind !== 'block') return level(stack);
  block.first ??= [...stack];
  stack.splice(0, stack.length, ...block.entry);
  return level(stack.slice(0, stack.indexOf(block)));
}

/**
 * `end…`: removes its block. Elements a branch left open stay open (a `<div>` opened by each branch of an `if` is one
 * element), except those whose end tag is optional. Returns the level of the tag itself.
 */
export function closeBlock(stack: Frame[], name: string): number {
  const at = stack.findLastIndex((f) => f.kind === 'block' && f.name === name);
  const block = stack[at];
  if (block?.kind !== 'block') return level(stack);
  if (block.first) stack.splice(0, stack.length, ...block.first);
  const index = stack.indexOf(block);
  const outer = stack.slice(0, index);
  const kept = stack
    .slice(index + 1)
    .filter((f) => f.kind === 'element' && !OPTIONAL_END.has(f.name));
  stack.splice(0, stack.length, ...outer, ...kept);
  return level(outer);
}
