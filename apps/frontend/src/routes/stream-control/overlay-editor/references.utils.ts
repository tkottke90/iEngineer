// The Fields and Metrics tabs' pure helpers, ported from apps/hub-server/src/overlays/ui/field-reference.tsx and
// metrics-panel.tsx (Docs/Specs/stream-control-overlay-references.md).
import { ALL_ALIASES, SESSION_ALIAS, TEAMMATES, type OverlayField } from '@iracing-engineer/types';
import type { ExposedMetric } from '@/services/metrics.service';
import { extensionOf, isPicture } from '../overlays.utils';

/** The value at a catalogue path; a `[]` segment reads the list's first item. */
export function valueAt(data: unknown, path: string): unknown {
  let cur: unknown = data;
  for (const seg of path.split('.')) {
    if (cur === null || cur === undefined) return cur;
    const isArray = seg.endsWith('[]');
    cur = (cur as Record<string, unknown>)[isArray ? seg.slice(0, -2) : seg];
    if (isArray) cur = Array.isArray(cur) ? cur[0] : undefined;
  }
  return cur;
}

/** A value as the tab shows it: numbers to 3 decimals, strings quoted, `null`, and the shape of lists and objects. */
export function formatValue(v: unknown): string {
  if (v === undefined) return '';
  if (v === null) return 'null';
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? '' : 's'}`;
  if (typeof v === 'object') return '{…}';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  return JSON.stringify(v);
}

/** The loop variable for a list: `d` for the standings (drivers), `b` for the rest (battles, as the hub). */
const itemName = (list: string) => (list === 'standings' ? 'd' : 'b');

/** What clicking a field inserts: the expression, or a loop over the list it sits in. */
export function fieldSnippet(f: OverlayField): string {
  const arr = f.path.indexOf('[]');
  if (arr === -1) return `{{ ${f.path} }}`;
  const list = f.path.slice(0, arr);
  const rest = f.path.slice(arr + 3);
  const item = itemName(list);
  return `{% for ${item} in ${list} %}{{ ${item}${rest ? `.${rest}` : ''} }}{% endfor %}`;
}

/** A list's own loop, with an empty body to fill in. */
export function loopSnippet(listPath: string): string {
  const item = itemName(listPath);
  return `{% for ${item} in ${listPath} %}\n  {{ ${item} }}\n{% endfor %}`;
}

export interface FieldNode {
  /** The last path segment; `standings[]` for a list. */
  name: string;
  field: OverlayField;
  children: FieldNode[];
}

/** The catalogue path of the node that holds `path` (`standings[].name` → `standings`). */
function parentPath(path: string): string | null {
  const i = path.lastIndexOf('.');
  return i === -1 ? null : path.slice(0, i).replace(/\[\]$/, '');
}

/** The flat catalogue nested by path: objects and lists are branches; a field whose parent is missing stays on top. */
export function buildFieldTree(fields: readonly OverlayField[]): FieldNode[] {
  const nodes = new Map<string, FieldNode>();
  for (const field of fields) {
    const name = field.path.slice(field.path.lastIndexOf('.') + 1);
    nodes.set(field.path, {
      name: field.type === 'array' ? `${name}[]` : name,
      field,
      children: [],
    });
  }
  const roots: FieldNode[] = [];
  for (const node of nodes.values()) {
    const parent = parentPath(node.field.path);
    const holder = parent === null ? undefined : nodes.get(parent);
    (holder ? holder.children : roots).push(node);
  }
  return roots;
}

export const isBranch = (n: FieldNode) => n.field.type === 'object' || n.field.type === 'array';

/** Whether this field's own path or description holds the (lowercase) query. */
export const selfMatches = (n: FieldNode, q: string) =>
  n.field.path.toLowerCase().includes(q) || n.field.description.toLowerCase().includes(q);

/** Whether this field or anything under it matches. */
export const fieldMatches = (n: FieldNode, q: string): boolean =>
  selfMatches(n, q) || n.children.some((c) => fieldMatches(c, q));

/**
 * Who a metric can be about: every alias, the whole session included; a telemetry-sample metric (no car) only the
 * player, the current driver and the session.
 */
export function aliasesFor(metric: ExposedMetric): readonly string[] {
  return metric.playerOnly ? ['player', 'current', SESSION_ALIAS] : ALL_ALIASES;
}

const member = (series: boolean) => (series ? 'points' : 'value');

export function metricSnippet(slug: string, alias: string, series: boolean): string {
  return `{{ metrics.${slug}.${alias}.${member(series)} }}`;
}

/** A loop over every driver of the player's car. */
export function teammatesSnippet(slug: string, series: boolean): string {
  return `{% for t in metrics.${slug}.${TEAMMATES} %}{{ t.driver.name }}: {{ t.${member(series)} }}\n{% endfor %}`;
}

/** The player against the car ahead, printing `—` rather than a wrong number when either has no data. */
export function comparisonSnippet(slug: string): string {
  const a = `metrics.${slug}.player.value`;
  const b = `metrics.${slug}.ahead.value`;
  return `{% if ${a} is number and ${b} is number %}{{ (${a} - ${b}) | round(3) }}{% else %}—{% endif %}`;
}

/** A metric's value under an alias: the number, its status when there is none, or a series' point count. */
export function formatMetric(entry: unknown, series: boolean): string {
  if (entry === undefined) return '';
  const e = entry as { status?: string; value?: number | null; points?: unknown[] } | null;
  if (!e) return '—';
  if (series) return `${e.points?.length ?? 0} pts`;
  return typeof e.value === 'number'
    ? String(Math.round(e.value * 1000) / 1000)
    : (e.status ?? '—');
}

/**
 * What clicking a style's asset inserts into the target file (Docs/Specs/stream-control-style-assets.md §2): an image,
 * stylesheet or font in markup, `url()`, `@import` or `@font-face` in CSS, the quoted URL in a script or JSON.
 *
 * The URL is relative, `_style/<asset>`: an overlay's style files sit under its own keyed URL
 * (Docs/Specs/overlay-public-urls.md). A template renders into the page and a script resolves against the page, so both
 * use it as it is; a stylesheet resolves against its own folder, so one in `css/` gets `../_style/<asset>`.
 */
export function styleAssetSnippet(assetPath: string, targetPath: string): string {
  const target = extensionOf(targetPath);
  const depth = target === 'css' ? targetPath.split('/').length - 1 : 0;
  const url = `${'../'.repeat(depth)}_style/${assetPath}`;
  if (target === 'js' || target === 'mjs' || target === 'json') return `"${url}"`;
  const css = target === 'css';
  const file = assetPath.slice(assetPath.lastIndexOf('/') + 1);
  const stem = file.includes('.') ? file.slice(0, file.lastIndexOf('.')) : file;
  const asset = extensionOf(assetPath);
  if (isPicture(assetPath)) return css ? `url("${url}")` : `<img src="${url}" alt="${stem}">`;
  if (asset === 'css')
    return css ? `@import url("${url}");` : `<link rel="stylesheet" href="${url}">`;
  if (asset === 'woff2') {
    const face = `@font-face { font-family: "${stem}"; src: url("${url}") format("woff2"); }`;
    return css ? face : `<style>${face}</style>`;
  }
  return `"${url}"`;
}
