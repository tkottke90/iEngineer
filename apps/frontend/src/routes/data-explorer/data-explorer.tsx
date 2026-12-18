import { useComputed } from '@preact/signals';
import { Play } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { AppLayout } from '@/components/layout/app-layout';
import { ExploreModel } from '@/models/explore-query.model';
import { exploreApi } from '@/services/explore.service';
import { cn } from '@/utilities/cn';
import {
  DEFAULT_QUERY,
  EXAMPLES,
  decodeQuery,
  encodeQuery,
  exampleQuery,
  parseView,
  type ExploreView,
} from './explore-query.utils';
import { PipelineBar } from './pipeline-bar';
import { ResultView } from './results/result-view';

/**
 * `/data-explorer` (Docs/Specs/data-explorer-view.md §3). The URL is the source of truth for what ran: `?q=` holds the
 * query and `?view=` the view. Run pushes a history entry, so Back returns to the previous query; opening a URL, Back
 * and choosing an example all run at once. Editing a chip changes only the draft until Run.
 */
export function DataExplorer() {
  const { path, query: url, route } = useLocation();
  const modelRef = useRef<ExploreModel | null>(null);
  modelRef.current ??= new ExploreModel(exploreApi);
  const model = modelRef.current;
  const urlQuery = url.q;
  const urlView = parseView(url.view);

  const sessions = model.sessions.value;
  const catalogue = model.catalogue.value;
  const ready = sessions !== null && sessions.length > 0;
  const running = useComputed(() => model.status.value === 'running');
  const ms = useComputed(() => {
    const result = model.result.value;
    return result && model.status.value === 'ready' ? `${result.ms} ms` : '';
  });

  useEffect(() => {
    void model.load();
  }, [model]);

  // URL → model: the query that ran is the URL's, so a reload, a shared link and Back all show the same thing.
  useEffect(() => {
    if (ready) void model.run(decodeQuery(urlQuery) ?? DEFAULT_QUERY);
  }, [urlQuery, ready, model]);

  useEffect(() => {
    model.chosenView.value = urlView;
  }, [urlView, model]);

  const href = (q: string, view: ExploreView | null) =>
    `${path}?q=${encodeURIComponent(q)}${view ? `&view=${view}` : ''}`;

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

  const subHeader = (
    <div class="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
      <h1 class="text-sm font-semibold tracking-widest text-text uppercase">Data Explorer</h1>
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
      <span class="ml-auto flex items-center gap-3">
        <span class="text-xs text-text-muted" aria-live="polite">
          {ms}
        </span>
        <button
          type="button"
          class={cn(KEY, 'flex items-center gap-2')}
          disabled={!ready || running.value}
          onClick={run}
        >
          <Play size={14} aria-hidden="true" />
          {running.value ? 'Running…' : 'Run'}
        </button>
      </span>
    </div>
  );

  return (
    <AppLayout subHeader={subHeader}>
      <Body model={model} onView={chooseView} />
    </AppLayout>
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
