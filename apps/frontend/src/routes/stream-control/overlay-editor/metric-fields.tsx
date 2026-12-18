import { useSignal, type Signal } from '@preact/signals';
import { ChevronDown, ChevronRight } from 'lucide-preact';
import { useEffect } from 'preact/hooks';
import type { ExposedMetric } from '@/services/metrics.service';
import { listOverlayMetrics } from '@/services/overlays.service';
import { aliasesFor, formatMetric, metricSnippet, valueAt } from './references.utils';

interface MetricFieldsProps {
  /** The overlay being edited (`owner/slug`): its owner's metrics are listed. */
  path: string;
  data: unknown;
  /** The panel's search, lowercased. */
  query: string;
  expanded: Signal<ReadonlySet<string>>;
  onInsert: (text: string) => void;
  list?: typeof listOverlayMetrics;
}

/**
 * Fields → Metrics: the overlay owner's saved metrics as `metrics.<slug>.<alias>`, each alias with its value now; a click
 * inserts it like any field (Docs/Specs/metric-builder.md §5). The built-ins stay in the Metrics tab.
 */
export function MetricFields({
  path,
  data,
  query,
  expanded,
  onInsert,
  list = listOverlayMetrics,
}: MetricFieldsProps) {
  const metrics = useSignal<ExposedMetric[] | null>(null);

  useEffect(() => {
    let stale = false;
    list(path)
      .then((m) => {
        if (!stale) metrics.value = m;
      })
      .catch(() => {
        if (!stale) metrics.value = [];
      });
    return () => {
      stale = true;
    };
  }, [path, list, metrics]);

  const all = metrics.value ?? [];
  const shown = all
    .map((m) => {
      const self =
        !query || m.name.toLowerCase().includes(query) || `metrics.${m.slug}`.includes(query);
      const aliases = aliasesFor(m).filter((a) => self || `metrics.${m.slug}.${a}`.includes(query));
      return { m, aliases };
    })
    .filter((x) => x.aliases.length > 0);
  if (shown.length === 0) return null;

  return (
    <section aria-label="Your metrics" class="flex flex-col gap-1">
      <h3 class="m-0 text-xs font-semibold tracking-widest text-text-muted uppercase">Metrics</h3>
      <ul role="tree" aria-label="Metric fields" class="m-0 list-none p-0">
        {shown.map(({ m, aliases }) => {
          const key = `metrics.${m.slug}`;
          const open = Boolean(query) || expanded.value.has(key);
          return (
            <li key={m.slug} role="treeitem" aria-expanded={open}>
              <button
                type="button"
                title={key}
                aria-label={`${open ? 'Close' : 'Open'} ${key}`}
                class="flex w-full cursor-pointer items-center gap-1 rounded-theme-sm px-1 py-1 text-left text-sm font-semibold hover:bg-surface-alt"
                onClick={() => {
                  const next = new Set(expanded.peek());
                  if (!next.delete(key)) next.add(key);
                  expanded.value = next;
                }}
              >
                {open ? (
                  <ChevronDown size={14} aria-hidden="true" />
                ) : (
                  <ChevronRight size={14} aria-hidden="true" />
                )}
                <span class="truncate">{m.slug}</span>
                <span class="truncate text-xs font-normal text-text-muted">{m.name}</span>
              </button>
              {open && (
                <ul role="group" class="m-0 list-none p-0">
                  {aliases.map((alias) => {
                    const fieldPath = `${key}.${alias}`;
                    return (
                      <li key={alias} role="treeitem" style={{ paddingLeft: '0.75rem' }}>
                        <button
                          type="button"
                          title={fieldPath}
                          class="flex w-full cursor-pointer items-baseline justify-between gap-2 rounded-theme-sm px-1 py-1 text-left text-sm hover:bg-surface-alt"
                          onClick={() => onInsert(metricSnippet(m.slug, alias, m.series))}
                        >
                          <span>{alias}</span>
                          <span class="truncate font-mono text-xs text-brand-500">
                            {formatMetric(valueAt(data, fieldPath), m.series)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
