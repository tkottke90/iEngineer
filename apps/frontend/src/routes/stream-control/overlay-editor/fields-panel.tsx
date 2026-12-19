import { OVERLAY_FIELDS } from '@iracing-engineer/types';
import { useSignal, type ReadonlySignal, type Signal } from '@preact/signals';
import { ChevronDown, ChevronRight } from 'lucide-preact';
import { useMemo } from 'preact/hooks';
import { INPUT } from '@/components/camera/camera-controls';
import { cn } from '@/utilities/cn';
import {
  buildFieldTree,
  fieldMatches,
  fieldSnippet,
  formatValue,
  isBranch,
  loopSnippet,
  selfMatches,
  valueAt,
  type FieldNode,
} from './references.utils';
import { MetricFields } from './metric-fields';
import type { OverlayDataState } from './use-overlay-data';

interface FieldsPanelProps {
  data: ReadonlySignal<unknown>;
  state: ReadonlySignal<OverlayDataState>;
  onInsert: (text: string) => void;
  /** The overlay being edited (`owner/slug`), for its owner's metrics; none lists no metrics. */
  path?: string;
}

/** Every template field, with its value now; a click inserts it (Docs/Specs/stream-control-overlay-references.md §2). */
export function FieldsPanel({ data, state, onInsert, path }: FieldsPanelProps) {
  const query = useSignal('');
  const expanded = useSignal<ReadonlySet<string>>(new Set());
  const tree = useMemo(() => buildFieldTree(OVERLAY_FIELDS), []);
  const q = query.value.trim().toLowerCase();

  return (
    <section aria-label="Fields" class="flex flex-col gap-2">
      <a
        href="/data-explorer/reference#overlay-fields"
        class="self-end text-xs text-text-muted underline hover:text-text"
      >
        Full reference ↗
      </a>
      <input
        type="search"
        aria-label="Search fields"
        placeholder="Search fields"
        class={INPUT}
        value={query}
        onInput={(e) => (query.value = e.currentTarget.value)}
      />
      <p class="m-0 text-xs text-text-muted">
        Click a field to insert it at the cursor. Lists show their first item.
      </p>
      {state.value === 'no-live' && (
        <p role="status" class="m-0 text-xs text-warning-500">
          No live data: start a session or switch the preview to Sample.
        </p>
      )}
      <ul role="tree" aria-label="Template fields" class="m-0 list-none p-0">
        <Nodes
          nodes={tree}
          data={data.value}
          query={q}
          showAll={false}
          depth={0}
          expanded={expanded}
          onInsert={onInsert}
        />
      </ul>
      {path && (
        <MetricFields
          path={path}
          data={data.value}
          query={q}
          expanded={expanded}
          onInsert={onInsert}
        />
      )}
    </section>
  );
}

interface NodesProps {
  nodes: FieldNode[];
  data: unknown;
  query: string;
  /** Show every child: the branch itself matched the search. */
  showAll: boolean;
  depth: number;
  expanded: Signal<ReadonlySet<string>>;
  onInsert: (text: string) => void;
}

function Nodes({ nodes, data, query, showAll, depth, expanded, onInsert }: NodesProps) {
  const indent = { paddingLeft: `${depth * 0.75}rem` };
  return (
    <>
      {nodes
        .filter((n) => !query || showAll || fieldMatches(n, query))
        .map((n) => {
          const { path, type, description } = n.field;
          if (!isBranch(n)) {
            return (
              <li key={path} role="treeitem" style={indent}>
                <button
                  type="button"
                  title={path}
                  class="flex w-full cursor-pointer flex-col gap-0.5 rounded-theme-sm px-1 py-1 text-left hover:bg-surface-alt"
                  onClick={() => onInsert(fieldSnippet(n.field))}
                >
                  <span class="truncate text-sm">{n.name}</span>
                  <span class="truncate font-mono text-xs text-brand-500">
                    {formatValue(valueAt(data, path))}
                  </span>
                  <span class="text-xs text-text-muted">{description}</span>
                </button>
              </li>
            );
          }
          const open = Boolean(query) || expanded.value.has(path);
          const value = valueAt(data, path);
          return (
            <li key={path} role="treeitem" aria-expanded={open} style={indent}>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  title={path}
                  aria-label={`${open ? 'Close' : 'Open'} ${path}`}
                  class="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-theme-sm px-1 py-1 text-left text-sm font-semibold hover:bg-surface-alt"
                  onClick={() => {
                    const next = new Set(expanded.peek());
                    if (!next.delete(path)) next.add(path);
                    expanded.value = next;
                  }}
                >
                  {open ? (
                    <ChevronDown size={14} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={14} aria-hidden="true" />
                  )}
                  <span class="truncate">{n.name}</span>
                  {(Array.isArray(value) || value === null) && (
                    <span class="ml-1 text-xs font-normal text-text-muted">
                      {formatValue(value)}
                    </span>
                  )}
                </button>
                {type === 'array' && (
                  <button
                    type="button"
                    title={`Loop over ${path}`}
                    class={cn(
                      'cursor-pointer rounded-theme-sm px-1.5 py-0.5 text-xs text-text-muted hover:bg-surface-alt hover:text-text',
                    )}
                    onClick={() => onInsert(loopSnippet(path))}
                  >
                    loop
                  </button>
                )}
              </div>
              {open && (
                <ul role="group" class="m-0 list-none p-0">
                  <Nodes
                    nodes={n.children}
                    data={data}
                    query={query}
                    showAll={showAll || (Boolean(query) && selfMatches(n, query))}
                    depth={depth + 1}
                    expanded={expanded}
                    onInsert={onInsert}
                  />
                </ul>
              )}
            </li>
          );
        })}
    </>
  );
}
