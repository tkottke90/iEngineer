import { batch, useSignal, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { overlayError } from '@/models/overlay-list.model';
import { listBuiltinMetrics, type ExposedMetric } from '@/services/metrics.service';
import {
  aliasesFor,
  comparisonSnippet,
  formatMetric,
  metricSnippet,
  teammatesSnippet,
} from './references.utils';
import { TEAMMATES } from '@iracing-engineer/types';

interface MetricsPanelProps {
  data: ReadonlySignal<unknown>;
  onInsert: (text: string) => void;
  list?: typeof listBuiltinMetrics;
}

const ROW =
  'flex w-full cursor-pointer items-baseline justify-between gap-2 rounded-theme-sm px-1 py-1 text-left text-sm hover:bg-surface-alt';

/** The metrics offered to overlays, by alias, with their values now (Docs/Specs/stream-control-overlay-references.md §3). */
export function MetricsPanel({ data, onInsert, list = listBuiltinMetrics }: MetricsPanelProps) {
  const metrics = useSignal<ExposedMetric[] | null>(null);
  const error = useSignal<string | null>(null);

  const load = async () => {
    batch(() => {
      metrics.value = null;
      error.value = null;
    });
    try {
      metrics.value = await list();
    } catch (e) {
      error.value = overlayError(e);
    }
  };

  useEffect(() => {
    void load();
    // load reads nothing that changes: it runs once per opening of the tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error.value) {
    return (
      <p role="alert" class="m-0 flex items-center gap-3 text-sm text-danger-500">
        {error}
        <button type="button" class={KEY} onClick={() => void load()}>
          Retry
        </button>
      </p>
    );
  }
  if (metrics.value === null) return <p class="m-0 text-sm text-text-muted">Loading metrics…</p>;
  if (metrics.value.length === 0) {
    return (
      <p class="m-0 text-sm text-text-muted">
        No built-in metrics yet: the server seeds them when it can reach the database. Your own
        metrics are under Fields.
      </p>
    );
  }

  const values = ((data.value as { metrics?: Record<string, Record<string, unknown>> } | null)
    ?.metrics ?? {}) as Record<string, Record<string, unknown>>;

  return (
    <section aria-label="Metrics" class="flex flex-col gap-3">
      <p class="m-0 text-xs text-text-muted">Click an alias to insert its value at the cursor.</p>
      {metrics.value.map((m) => (
        <section key={m.slug} aria-label={m.name} class="flex flex-col gap-1">
          <h3 class="m-0 flex flex-wrap items-baseline gap-2 text-sm font-semibold">
            {m.name} <code class="text-xs font-normal text-text-muted">{m.slug}</code>
            {m.series && <span class="text-xs font-normal text-text-muted">series</span>}
          </h3>
          <ul class="m-0 list-none p-0">
            {aliasesFor(m).map((alias) => (
              <li key={alias}>
                <button
                  type="button"
                  class={ROW}
                  onClick={() => onInsert(metricSnippet(m.slug, alias, m.series))}
                >
                  <span>{alias}</span>
                  <span class="font-mono text-xs text-brand-500">
                    {formatMetric(values[m.slug]?.[alias], m.series)}
                  </span>
                </button>
              </li>
            ))}
            {!m.playerOnly && (
              <li>
                <button
                  type="button"
                  class={ROW}
                  onClick={() => onInsert(teammatesSnippet(m.slug, m.series))}
                >
                  <span>{TEAMMATES}</span>
                  <span class="text-xs text-text-muted">each driver</span>
                </button>
              </li>
            )}
          </ul>
          {!m.series && (
            <button
              type="button"
              class={`${KEY} self-start`}
              onClick={() => onInsert(comparisonSnippet(m.slug))}
            >
              Insert comparison
            </button>
          )}
        </section>
      ))}
    </section>
  );
}
