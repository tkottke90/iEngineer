import { definitionToQuery, queryToDefinition } from '@iracing-engineer/types';
import { useComputed, useSignal } from '@preact/signals';
import { Play, X } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { ExploreModel } from '@/models/explore-query.model';
import { exploreApi, type SessionCar } from '@/services/explore.service';
import { cn } from '@/utilities/cn';
import { DataExplorerLayout } from './data-explorer-layout';
import {
  DEFAULT_QUERY,
  EXAMPLES,
  EXAMPLE_GROUPS,
  chartTitle,
  decodeQuery,
  encodeQuery,
  exampleQuery,
  parseFlags,
  parseGaps,
  parseLineWidth,
  parseYRange,
  yScaleKey,
  parseView,
  type ExploreView,
  type FlagsMode,
  type GapsMode,
  type LineWidth,
  type YRange,
  saveRefusal,
} from './explore-query.utils';
import { PipelineBar } from './pipeline-bar';
import { autoYDomain } from './results/chart.utils';
import { ResultView } from './results/result-view';
import { SaveMetricDialog } from './save-metric-dialog';
import { LivePill } from './live-pill';
import { useExploreLive } from './use-explore-live';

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
  const flags = parseFlags(url.flags);
  const gaps = parseGaps(url.gaps);
  const lineWidth = parseLineWidth(url.width);
  const yRange = parseYRange(url.y);

  const sessions = model.sessions.value;
  const catalogue = model.catalogue.value;
  const editing = model.editing.value;
  const ready = sessions !== null && sessions.length > 0;
  const running = useComputed(() => model.status.value === 'running');
  const ms = useComputed(() => {
    const result = model.result.value;
    return result && model.status.value === 'ready' ? `${result.ms} ms` : '';
  });
  useExploreLive(model);
  const refusal = useComputed(() => saveRefusal(model.query.value));
  const grouped = useComputed(() => refusal.value !== null);
  const saving = useSignal(false);
  const savedQuery = useSignal<string | null>(null);
  const saved = useComputed(
    () => savedQuery.value !== null && savedQuery.value === encodeQuery(model.query.value),
  );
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
    else if (editingId === metricId)
      void model.run(definitionToQuery(model.editing.peek()!.definition));
  }, [urlQuery, ready, metricId, editingId, model]);

  useEffect(() => {
    model.chosenView.value = urlView;
  }, [urlView, model]);

  // The draft's one session (or the newest), for picking its cars by number.
  const carsSession =
    model.query.value.sessions.length > 1
      ? null
      : (model.query.value.sessions[0] ?? sessions?.[0]?.sessionKey ?? null);
  useEffect(() => {
    if (carsSession) void model.loadCars(carsSession);
  }, [carsSession, model]);

  const href = (
    q: string,
    view: ExploreView | null,
    metric: number | null = metricId,
    flagsMode: FlagsMode = flags,
    gapsMode: GapsMode = gaps,
    width: LineWidth = lineWidth,
    range: YRange | null = yRange,
  ) => {
    const params = [`q=${encodeURIComponent(q)}`];
    if (view) params.push(`view=${view}`);
    if (metric !== null) params.push(`metric=${metric}`);
    if (flagsMode === 'hollow') params.push('flags=hollow');
    if (gapsMode !== 'break') params.push(`gaps=${gapsMode}`);
    if (width !== 2) params.push(`width=${width}`);
    // A hand-set range holds only while the values stay on the same scale.
    const next = decodeQuery(q);
    const shown = model.ran.peek();
    if (range && next && shown && yScaleKey(next) === yScaleKey(shown))
      params.push(`y=${range.join(',')}`);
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

  // How flagged laps are drawn is the page's, not the query's: viewers who choose differently share one result.
  const chooseFlags = (mode: FlagsMode) =>
    route(href(urlQuery ?? encodeQuery(model.query.value), urlView, metricId, mode), true);

  const chooseGaps = (mode: GapsMode) =>
    route(href(urlQuery ?? encodeQuery(model.query.value), urlView, metricId, flags, mode), true);

  const chooseLineWidth = (width: LineWidth) =>
    route(
      href(urlQuery ?? encodeQuery(model.query.value), urlView, metricId, flags, gaps, width),
      true,
    );

  const chooseYRange = (range: YRange | null) =>
    route(
      href(
        urlQuery ?? encodeQuery(model.query.value),
        urlView,
        metricId,
        flags,
        gaps,
        lineWidth,
        range,
      ),
      true,
    );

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
          if (example)
            route(
              href(encodeQuery(exampleQuery(example, model.query.value.sessions, catalogue)), null),
            );
        }}
      >
        <option value="">Examples…</option>
        {EXAMPLE_GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.examples.map((x) => (
              <option key={x.name} value={x.name}>
                {x.name}
              </option>
            ))}
          </optgroup>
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
      {saved.value ? (
        <span class="text-xs text-text-muted" aria-live="polite">
          Saved
        </span>
      ) : model.result.value?.live && model.status.value === 'ready' ? (
        <LivePill model={model} />
      ) : (
        <span class="text-xs text-text-muted" aria-live="polite">
          {ms}
        </span>
      )}
      {editing ? (
        <>
          <button
            type="button"
            class={KEY}
            disabled={!ready || grouped.value || saving.value}
            title={saveTitle}
            onClick={update}
          >
            {saving.value ? 'Saving…' : 'Update metric'}
          </button>
          <button
            type="button"
            class={KEY}
            disabled={!ready || grouped.value}
            title={saveTitle}
            onClick={() => (dialog.value = true)}
          >
            Save as new
          </button>
        </>
      ) : (
        <button
          type="button"
          class={KEY}
          disabled={!ready || grouped.value}
          title={saveTitle}
          onClick={() => (dialog.value = true)}
        >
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
      <Body
        model={model}
        onView={chooseView}
        flags={flags}
        onFlags={chooseFlags}
        gaps={gaps}
        onGaps={chooseGaps}
        lineWidth={lineWidth}
        onLineWidth={chooseLineWidth}
        yRange={yRange}
        onYRange={chooseYRange}
        cars={carsSession ? (model.cars.value.get(carsSession) ?? null) : null}
      />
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

function Body({
  model,
  onView,
  flags,
  onFlags,
  gaps,
  onGaps,
  lineWidth,
  onLineWidth,
  yRange,
  onYRange,
  cars,
}: {
  gaps: GapsMode;
  onGaps: (gaps: GapsMode) => void;
  lineWidth: LineWidth;
  onLineWidth: (width: LineWidth) => void;
  yRange: YRange | null;
  onYRange: (range: YRange | null) => void;
  model: ExploreModel;
  onView: (view: ExploreView) => void;
  flags: FlagsMode;
  onFlags: (flags: FlagsMode) => void;
  cars: readonly SessionCar[] | null;
}) {
  const loadError = model.loadError.value;
  const sessions = model.sessions.value;
  const catalogue = model.catalogue.value;

  if (loadError)
    return (
      <p role="alert" class="text-sm text-danger-500">
        {loadError}
      </p>
    );
  if (sessions === null || catalogue === null)
    return <p class="text-sm text-text-muted">Loading…</p>;
  if (sessions.length === 0) {
    return (
      <p class="text-sm text-text-muted">
        No sessions yet. Your sessions appear here once you have raced with your client signed in.
      </p>
    );
  }
  const error = model.error.value;
  const result = model.result.value;
  const autoY = result?.shape === 'series' ? autoYDomain(result.series, gaps === 'zero') : null;
  return (
    <div class="flex flex-col gap-4">
      {/* Above the data panel, so an open chip editor is not drawn under it: each plate stacks on its own. */}
      <section aria-label="Filters" class="ht-plate z-10 p-4">
        <PipelineBar
          query={model.query}
          catalogue={catalogue}
          sessions={sessions}
          view={model.view.value}
          onView={onView}
          cars={cars}
          flags={flags}
          onFlags={onFlags}
          gaps={gaps}
          onGaps={onGaps}
          lineWidth={lineWidth}
          onLineWidth={onLineWidth}
          yRange={yRange}
          autoY={autoY}
          field={model.ran.value?.field}
          onYRange={onYRange}
        />
      </section>
      {error && (
        <p role="alert" class="text-sm text-danger-500">
          {error}
        </p>
      )}
      {/* A single value is drawn as a plate of its own. */}
      {model.result.value && model.result.value.shape !== 'value' ? (
        <div class="ht-plate flex flex-col gap-3 p-4">
          <ResultTitle model={model} />
          <ResultView
            model={model}
            flags={flags}
            gaps={gaps}
            lineWidth={lineWidth}
            yRange={yRange}
          />
        </div>
      ) : (
        <ResultView model={model} flags={flags} gaps={gaps} />
      )}
    </div>
  );
}

/** The result's title, from the query that ran rather than the chips being edited. */
function ResultTitle({ model }: { model: ExploreModel }) {
  const ran = model.ran.value;
  const result = model.result.value;
  if (!ran || !result) return null;
  const only = result.sessions.length === 1 ? result.sessions[0] : null;
  const cars = only ? model.cars.value.get(only) : undefined;
  const { title, subtitle } = chartTitle(
    ran,
    result.sessions,
    model.sessions.value ?? [],
    (carIdx) => cars?.find((c) => c.carIdx === carIdx)?.carNumber ?? null,
  );
  return (
    <header>
      <h2 class="ht-plate-title m-0">{title}</h2>
      <p class="m-0 text-xs text-text-muted">{subtitle}</p>
    </header>
  );
}
