import { definitionToQuery, queryToDefinition } from '@iracing-engineer/types';
import { useComputed, useSignal } from '@preact/signals';
import { Play, X } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { ExploreModel } from '@/models/explore-query.model';
import { exploreApi } from '@/services/explore.service';
import { cn } from '@/utilities/cn';
import { DataExplorerLayout } from './data-explorer-layout';
import {
  DEFAULT_QUERY,
  EXAMPLES,
  decodeQuery,
  encodeQuery,
  exampleQuery,
  parseView,
  type ExploreView,
  saveRefusal,
} from './explore-query.utils';
import { PipelineBar } from './pipeline-bar';
import { ResultView } from './results/result-view';
import { SaveMetricDialog } from './save-metric-dialog';

/** A metric id from `?metric=`, or null. */
function parseMetricId(raw: string | undefined): number | null {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * `/data-explorer` (Docs/Specs/data-explorer-view.md §3). The URL is the source of truth for what ran: `?q=` holds the
 * query and `?view=` the view. Run pushes a history entry, so Back returns to the previous query; opening a URL, Back
 * and choosing an example all run at once. Editing a chip changes only the draft until Run.
 *
 * `?metric=<id>` opens a saved metric for editing (Docs/Specs/metric-builder.md §2): without `q` it runs the metric's
 * query, and Update metric saves the draft into it.
 */
export function DataExplorer() {
  const { path, query: url, route } = useLocation();
  const modelRef = useRef<ExploreModel | null>(null);
  modelRef.current ??= new ExploreModel(exploreApi);
  const model = modelRef.current;
  const urlQuery = url.q;
  const urlView = parseView(url.view);
  const metricId = parseMetricId(url.metric);

  const sessions = model.sessions.value;
  const catalogue = model.catalogue.value;
  const editing = model.editing.value;
  const ready = sessions !== null && sessions.length > 0;
  const running = useComputed(() => model.status.value === 'running');
  const ms = useComputed(() => {
    const result = model.result.value;
    return result && model.status.value === 'ready' ? `${result.ms} ms` : '';
  });
  const refusal = useComputed(() => saveRefusal(model.query.value));
  const grouped = useComputed(() => refusal.value !== null);
  const saving = useSignal(false);
  const savedQuery = useSignal<string | null>(null);
  const saved = useComputed(() => savedQuery.value !== null && savedQuery.value === encodeQuery(model.query.value));
  const dialog = useSignal(false);

  useEffect(() => {
    void model.load();
    void model.loadMine();
  }, [model]);

  useEffect(() => {
    if (metricId === null) model.editing.value = null;
    else if (model.editing.peek()?.id !== metricId) {
      void model.loadMetric(metricId).then((o) => {
        if (!o.ok) model.error.value = o.message;
      });
    }
  }, [metricId, model]);

  // URL → model: the query that ran is the URL's, so a reload, a shared link and Back all show the same thing.
  const editingId = editing?.id ?? null;
  useEffect(() => {
    if (!ready) return;
    if (urlQuery) void model.run(decodeQuery(urlQuery) ?? DEFAULT_QUERY);
    else if (metricId === null) void model.run(DEFAULT_QUERY);
    else if (editingId === metricId) void model.run(definitionToQuery(model.editing.peek()!.definition));
  }, [urlQuery, ready, metricId, editingId, model]);

  useEffect(() => {
    model.chosenView.value = urlView;
  }, [urlView, model]);

  const href = (q: string, view: ExploreView | null, metric: number | null = metricId) => {
    const params = [`q=${encodeURIComponent(q)}`];
    if (view) params.push(`view=${view}`);
    if (metric !== null) params.push(`metric=${metric}`);
    return `${path}?${params.join('&')}`;
  };

  const run = () => {
    const encoded = encodeQuery(model.query.value);
    // The same query again: the URL would not change, so run it here.
    if (encoded === urlQuery) void model.run(model.query.value);
    else route(href(encoded, urlView));
  };

  const chooseView = (view: ExploreView) => {
    model.chosenView.value = view;
    route(href(urlQuery ?? encodeQuery(model.query.value), view), true);
  };

  const update = async () => {
    saving.value = true;
    const outcome = await model.updateEditing();
    saving.value = false;
    if (outcome.ok) savedQuery.value = encodeQuery(model.query.value);
    else model.error.value = outcome.message;
  };

  const title = (
    <>
      <select
        aria-label="Examples"
        class={cn(INPUT, 'w-auto')}
        value=""
        disabled={!ready}
        onChange={(e) => {
          const example = EXAMPLES.find((x) => x.name === e.currentTarget.value);
          e.currentTarget.value = '';
          if (example) route(href(encodeQuery(exampleQuery(example, model.query.value.sessions, catalogue)), null));
        }}
      >
        <option value="">Examples…</option>
        {EXAMPLES.map((x) => (
          <option key={x.name} value={x.name}>
            {x.name}
          </option>
        ))}
      </select>
      {editing && (
        <span class="flex items-center gap-2 text-sm">
          <span class="text-text-muted">Editing</span>
          <em>{editing.name}</em>
          <button
            type="button"
            class="cursor-pointer text-text-muted hover:text-text"
            aria-label="Close the metric"
            onClick={() => route(href(urlQuery ?? encodeQuery(model.query.value), urlView, null))}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </span>
      )}
    </>
  );

  const saveTitle = refusal.value ?? undefined;
  const actions = (
    <>
      <span class="text-xs text-text-muted" aria-live="polite">
        {saved.value ? 'Saved' : ms}
      </span>
      {editing ? (
        <>
          <button type="button" class={KEY} disabled={!ready || grouped.value || saving.value} title={saveTitle} onClick={update}>
            {saving.value ? 'Saving…' : 'Update metric'}
          </button>
          <button type="button" class={KEY} disabled={!ready || grouped.value} title={saveTitle} onClick={() => (dialog.value = true)}>
            Save as new
          </button>
        </>
      ) : (
        <button type="button" class={KEY} disabled={!ready || grouped.value} title={saveTitle} onClick={() => (dialog.value = true)}>
          Save as metric
        </button>
      )}
      <button
        type="button"
        class={cn(KEY, 'flex items-center gap-2')}
        disabled={!ready || running.value}
        onClick={run}
      >
        <Play size={14} aria-hidden="true" />
        {running.value ? 'Running…' : 'Run'}
      </button>
    </>
  );

  const t = queryToDefinition(model.query.value);
  return (
    <DataExplorerLayout page="explore" title={title} actions={actions}>
      <Body model={model} onView={chooseView} />
      {dialog.value && (
        <SaveMetricDialog
          mode="save"
          taken={new Set((model.mine.value ?? []).flatMap((m) => (m.slug ? [m.slug] : [])))}
          dropped={t.ok ? t.dropped : []}
          onClose={() => (dialog.value = false)}
          onSubmit={async (values) => {
            const outcome = await model.saveAs(values);
            if (outcome.ok) {
              dialog.value = false;
              savedQuery.value = encodeQuery(model.query.value);
              route(href(encodeQuery(model.query.value), urlView, outcome.value.id), true);
            }
            return outcome;
          }}
        />
      )}
    </DataExplorerLayout>
  );
}

function Body({ model, onView }: { model: ExploreModel; onView: (view: ExploreView) => void }) {
  const loadError = model.loadError.value;
  const sessions = model.sessions.value;
  const catalogue = model.catalogue.value;

  if (loadError) return <p role="alert" class="text-sm text-danger-500">{loadError}</p>;
  if (sessions === null || catalogue === null) return <p class="text-sm text-text-muted">Loading…</p>;
  if (sessions.length === 0) {
    return (
      <p class="text-sm text-text-muted">
        No sessions yet. Your sessions appear here once you have raced with your client signed in.
      </p>
    );
  }
  const error = model.error.value;
  return (
    <div class="flex flex-col gap-4">
      <PipelineBar
        query={model.query}
        catalogue={catalogue}
        sessions={sessions}
        view={model.view.value}
        onView={onView}
      />
      {error && (
        <p role="alert" class="text-sm text-danger-500">
          {error}
        </p>
      )}
      <ResultView model={model} />
    </div>
  );
}
