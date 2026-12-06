import { useEffect, useMemo, useState } from 'preact/hooks';
import { OVERLAY_FIELDS, type OverlayField } from '@iracing-engineer/types';

interface Props {
  onInsert: (text: string) => void;
}

/** Value at a catalogue path; `[]` segments read the first array item. */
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

function show(v: unknown): string {
  if (v === undefined) return '';
  if (v === null) return 'null';
  if (Array.isArray(v)) return `[${v.length}]`;
  if (typeof v === 'object') return '{…}';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  return JSON.stringify(v);
}

/** What clicking a field inserts into the template. */
export function snippetFor(f: OverlayField): string {
  const arr = f.path.indexOf('[]');
  if (arr === -1) return `{{ ${f.path} }}`;
  const list = f.path.slice(0, arr);
  const rest = f.path.slice(arr + 3);
  const item = list === 'standings' ? 'd' : 'b';
  return `{% for ${item} in ${list} %}{{ ${item}${rest ? `.${rest}` : ''} }}{% endfor %}`;
}

export interface FieldNode {
  /** Label shown in the tree: the last path segment (`standings[]` for array items). */
  name: string;
  field: OverlayField;
  children: FieldNode[];
}

/** Catalogue path of the node that holds `path` (`standings[].name` → `standings`). */
function parentPath(path: string): string | null {
  const i = path.lastIndexOf('.');
  return i === -1 ? null : path.slice(0, i).replace(/\[\]$/, '');
}

/**
 * Nest the flat catalogue by path. Objects and arrays become branches; a field
 * whose parent is not in the catalogue stays at the top level.
 */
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

const isBranch = (n: FieldNode) => n.field.type === 'object' || n.field.type === 'array';

const selfMatches = (n: FieldNode, q: string) =>
  n.field.path.toLowerCase().includes(q) || n.field.description.toLowerCase().includes(q);
const matches = (n: FieldNode, q: string): boolean =>
  selfMatches(n, q) || n.children.some((c) => matches(c, q));

/** What a branch shows next to its name: item count, `{…}` or null. */
function branchValue(v: unknown): string {
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? '' : 's'}`;
  if (v === null) return 'null';
  return '';
}

interface TreeProps {
  nodes: FieldNode[];
  data: unknown;
  query: string;
  expanded: Set<string>;
  toggle: (path: string) => void;
  onInsert: (text: string) => void;
  /** Set under a branch that matched the search itself: show all its fields. */
  showAll?: boolean;
}

function FieldTree({ nodes, data, query, expanded, toggle, onInsert, showAll }: TreeProps) {
  return (
    <ul role="group">
      {nodes
        .filter((n) => !query || showAll || matches(n, query))
        .map((n) => {
          const f = n.field;
          const type = `${f.type}${f.nullable ? ' | null' : ''}`;
          if (!isBranch(n)) {
            return (
              <li key={f.path} role="treeitem">
                <button
                  type="button"
                  class="fields__leaf"
                  title={`${f.path}: ${f.description}`}
                  onClick={() => onInsert(snippetFor(f))}
                >
                  <code>{n.name}</code>
                  <span class="fields__type">{type}</span>
                  <span class="fields__value">{show(valueAt(data, f.path))}</span>
                  <span class="fields__desc">{f.description}</span>
                </button>
              </li>
            );
          }
          // While searching, every branch on a matching path is open.
          const open = Boolean(query) || expanded.has(f.path);
          return (
            <li key={f.path} role="treeitem" aria-expanded={open}>
              <div class="fields__branch">
                <button
                  type="button"
                  class="fields__toggle"
                  aria-expanded={open}
                  title={f.description}
                  onClick={() => toggle(f.path)}
                >
                  <span class="fields__chevron" aria-hidden="true">
                    {open ? '▾' : '▸'}
                  </span>
                  <code>{n.name}</code>
                  <span class="fields__type">{type}</span>
                  <span class="fields__value">{branchValue(valueAt(data, f.path))}</span>
                </button>
                {f.type === 'array' && (
                  <button
                    type="button"
                    class="fields__loop"
                    title={`Insert a loop over ${f.path}`}
                    onClick={() => onInsert(loopFor(f.path))}
                  >
                    {'{% for %}'}
                  </button>
                )}
              </div>
              {open && (
                <div class="fields__children">
                  <p class="fields__branch-desc">{f.description}</p>
                  <FieldTree
                    nodes={n.children}
                    data={data}
                    query={query}
                    expanded={expanded}
                    toggle={toggle}
                    onInsert={onInsert}
                    showAll={showAll || (Boolean(query) && selfMatches(n, query))}
                  />
                </div>
              )}
            </li>
          );
        })}
    </ul>
  );
}

/** An empty loop over an array field (`standings` → `d`, others → `b`). */
export function loopFor(arrayPath: string): string {
  const item = arrayPath === 'standings' ? 'd' : 'b';
  return `{% for ${item} in ${arrayPath} %}\n  {{ ${item} }}\n{% endfor %}`;
}

/**
 * The field catalogue as a tree: objects and arrays are collapsible branches,
 * values are leaves with their type, description and current live value.
 * Clicking a leaf inserts a snippet at the cursor; an array's `{% for %}`
 * button inserts a loop over it.
 */
export function FieldReference({ onInsert }: Props) {
  const [query, setQuery] = useState('');
  const [data, setData] = useState<unknown>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const tree = useMemo(() => buildFieldTree(OVERLAY_FIELDS), []);

  useEffect(() => {
    let stop = false;
    let version = '';
    const load = async () => {
      try {
        const res = await fetch(`/o/_data?since=${version}`, { cache: 'no-store' });
        if (res.status === 200) {
          const body = await res.json();
          version = String(body.dataVersion);
          if (!stop) setData(body.data);
        }
      } catch {
        // Hub unreachable: keep the last values.
      }
      if (!stop) setTimeout(load, 2000);
    };
    void load();
    return () => {
      stop = true;
    };
  }, []);

  const toggle = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const q = query.trim().toLowerCase();
  return (
    <div class="fields">
      <input
        type="search"
        placeholder="Search fields…"
        value={query}
        onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
      />
      <p class="note">
        Click a value to insert it. Values are live from the current session; lists show their first
        item.
      </p>
      <div class="fields__tree" role="tree" aria-label="Template fields">
        <FieldTree
          nodes={tree}
          data={data}
          query={q}
          expanded={expanded}
          toggle={toggle}
          onInsert={onInsert}
        />
      </div>
    </div>
  );
}
