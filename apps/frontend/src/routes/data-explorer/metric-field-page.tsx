import { fieldAnchor, fieldDoc, unitFor, type ExploreSeriesResult } from '@iracing-engineer/types';
import { useSignalEffect } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { INPUT } from '@/components/camera/camera-controls';
import {
  MetricField,
  type FieldBy,
  type FieldRow,
  type FieldView,
} from '@/models/metric-field.model';
import type { EvalTarget } from '@/services/metrics.service';
import { cn } from '@/utilities/cn';
import { DataExplorerLayout } from './data-explorer-layout';
import { encodeQuery } from './explore-query.utils';
import { LivePill } from './live-pill';
import { SessionForPickers, parseTarget, targetParams } from './metric-pickers';
import { formatValue, formatX, groupLabel } from './results/chart.utils';
import { LinesView } from './results/lines-view';
import { ResultFooter } from './results/result-footer';
import { useExploreLive } from './use-explore-live';

const CELL = 'border-b border-border px-3 py-2 align-top';

/**
 * `/data-explorer/metrics/:id` (Docs/Specs/metric-field-values.md §2): one metric across the field of a session, by car
 * or by driver, within a class; the followed car (or driver) highlighted. A value is a ranked table; a series is lines
 * or a table of each line's latest point. Live while the session is.
 */
export function MetricFieldPage() {
  const { params } = useRoute();
  const { path, query: url, route } = useLocation();
  const id = Number(params.id);
  const model = useMemo(() => new MetricField(), []);

  useEffect(() => {
    const carClass =
      url.class === 'all'
        ? null
        : url.class !== undefined && Number.isInteger(Number(url.class))
          ? Number(url.class)
          : undefined;
    void model.load(id, {
      session: url.session,
      target: parseTarget(url),
      by: url.by === 'driver' ? 'driver' : 'car',
      carClass,
      view: url.view === 'table' ? 'table' : 'lines',
    });
  }, [model, id]); // eslint-disable-line react-hooks/exhaustive-deps -- the URL is read once; after that the page writes it

  useExploreLive(model.explore);
  // A refresh brings a new result: the followed line, when the field leaves it out, follows.
  useSignalEffect(() => {
    const result = model.explore.result.value;
    if (model.series.peek()) void model.addFollowed(result);
  });

  /** Writes the page's state to the URL (defaults left out), so a link reopens the same view. */
  const syncUrl = () => {
    const p = targetParams(model.session.peek(), model.target.peek());
    if (model.by.peek() === 'driver') p.push('by=driver');
    const c = model.carClass.peek();
    if (c !== null) p.push(`class=${c}`);
    else if (model.classes.peek().length > 1) p.push('class=all');
    if (model.view.peek() === 'table' && model.series.peek()) p.push('view=table');
    route(p.length ? `${path}?${p.join('&')}` : path, true);
  };
  const act = (fn: () => Promise<void> | void) => async () => {
    await fn();
    syncUrl();
  };

  const metric = model.metric.value;
  const sessions = model.sessions.value;
  const back = (() => {
    const p = targetParams(model.session.value, model.target.value);
    return `/data-explorer/metrics${p.length ? `?${p.join('&')}` : ''}`;
  })();

  if (model.notFound.value) {
    return (
      <DataExplorerLayout page="metrics">
        <p role="alert" class="text-sm text-danger-500">
          That metric no longer exists. <a href="/data-explorer/metrics">Back to the metrics</a>
        </p>
      </DataExplorerLayout>
    );
  }

  const explore = model.explore;
  const result = explore.result.value;
  const ran = explore.ran.value;
  const live = result?.live && explore.status.value === 'ready';
  const field = metric?.definition.field ?? '';
  const unit = field === 'lap_time' || !metric ? '' : unitFor(metric.definition.source, field);
  const fmt = (v: number | null) =>
    v === null ? 'No data' : `${formatValue(field, v)}${unit ? ` ${unit}` : ''}`;

  const title = metric ? (
    <span class="flex items-center gap-3">
      <a href={back} class="text-xs text-text-muted hover:text-text">
        ← Metrics
      </a>
      <strong>{metric.name}</strong>
    </span>
  ) : null;

  return (
    <DataExplorerLayout
      page="metrics"
      title={title}
      actions={live ? <LivePill model={explore} /> : undefined}
    >
      {model.error.value && (
        <p role="alert" class="m-0 mb-3 text-sm text-danger-500">
          {model.error.value}
        </p>
      )}
      {!metric && !model.error.value && <p class="text-sm text-text-muted">Loading…</p>}
      {metric && (
        <div class="flex flex-col gap-4">
          <p class="m-0 text-xs text-text-muted">
            <a
              href={`/data-explorer/reference#${fieldAnchor(metric.definition.source, field)}`}
              class="underline hover:text-text"
            >
              {fieldDoc(metric.definition.source, field)?.label ?? field}
            </a>
            {' · '}
            {metric.description && <span>{metric.description} · </span>}
            {metric.slug && <code>metrics.{metric.slug}.&lt;alias&gt;</code>}
          </p>
          {model.sessionError.value && (
            <p role="alert" class="m-0 text-sm text-danger-500">
              Session not found: showing your newest session.
            </p>
          )}
          <div class="flex flex-wrap items-center gap-3">
            {sessions && sessions.length > 0 && (
              <SessionForPickers
                sessions={sessions}
                liveKey={model.liveKey.value}
                session={model.session.value}
                target={model.target.value}
                targets={model.targets.value}
                onChange={(s, t: EvalTarget) => void act(() => model.choose(s, t))()}
              />
            )}
            {model.classes.value.length > 1 && (
              <label class="flex items-center gap-2 text-xs text-text-muted">
                Class
                <select
                  aria-label="Class"
                  class={cn(INPUT, 'w-auto')}
                  value={model.carClass.value === null ? 'all' : String(model.carClass.value)}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    void act(() => model.setClass(v === 'all' ? null : Number(v)))();
                  }}
                >
                  <option value="all">All classes</option>
                  {model.classes.value.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div role="group" aria-label="Rows" class="flex gap-2">
              {(['car', 'driver'] as FieldBy[]).map((by) => (
                <button
                  key={by}
                  type="button"
                  class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
                  aria-pressed={model.by.value === by}
                  onClick={act(() => model.setBy(by))}
                >
                  {by === 'car' ? 'By car' : 'By driver'}
                </button>
              ))}
            </div>
            {model.series.value && (
              <div role="group" aria-label="View" class="flex gap-2">
                {(['lines', 'table'] as FieldView[]).map((v) => (
                  <button
                    key={v}
                    type="button"
                    class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
                    aria-pressed={model.view.value === v}
                    onClick={act(() => {
                      model.view.value = v;
                    })}
                  >
                    {v === 'lines' ? 'Lines' : 'Table'}
                  </button>
                ))}
              </div>
            )}
          </div>

          {explore.error.value ? (
            <p role="alert" class="text-sm text-danger-500">
              {explore.error.value}
            </p>
          ) : !result ? (
            <p class="text-sm text-text-muted">Loading…</p>
          ) : model.series.value && model.view.value === 'lines' ? (
            <FollowedLines model={model} />
          ) : (
            <FieldTable
              rows={model.tableRows.value}
              model={model}
              fmt={fmt}
              axis={ran?.axis ?? null}
            />
          )}
          {result && (
            <ResultFooter
              result={result}
              maxPoints={explore.catalogue.value?.limits.maxPoints ?? 0}
            />
          )}
          {ran && (
            <a
              class="self-start text-xs text-text-muted underline hover:text-text"
              href={`/data-explorer?q=${encodeURIComponent(encodeQuery(ran))}`}
            >
              Open in Data Explorer ↗
            </a>
          )}
        </div>
      )}
    </DataExplorerLayout>
  );
}

/** The field's lines and the followed one, its legend entry marked. */
function FollowedLines({ model }: { model: MetricField }) {
  const result = model.explore.result.value;
  const ran = model.explore.ran.value;
  if (result?.shape !== 'series' || !ran) return null;
  const series = model.lines.value.map((l) =>
    model.isFollowed(l.groups)
      ? {
          ...l,
          groups: l.groups.map((g, i) =>
            i === l.groups.length - 1 ? { ...g, label: `${g.label} (followed)` } : g,
          ),
        }
      : l,
  );
  const shown: ExploreSeriesResult = { ...result, series };
  return <LinesView result={shown} field={ran.field} axis={ran.axis ?? 'lap'} />;
}

/** The ranked field: the followed row lit, no data last, the order flipped from the value header. */
function FieldTable({
  rows,
  model,
  fmt,
  axis,
}: {
  rows: FieldRow[];
  model: MetricField;
  fmt: (v: number | null) => string;
  axis: Parameters<typeof formatX>[0] | null;
}) {
  const series = axis !== null;
  return (
    <div class="overflow-x-auto">
      <table class="w-full text-sm" aria-label="Field">
        <thead class="text-left text-xs tracking-widest text-text-muted uppercase">
          <tr>
            <th class={CELL} scope="col">
              #
            </th>
            <th class={CELL} scope="col">
              {model.by.value === 'car' ? 'Car' : 'Driver'}
            </th>
            {series && (
              <th class={CELL} scope="col">
                {axis === 'stint' ? 'Stint' : 'Lap'}
              </th>
            )}
            <th class={CELL} scope="col">
              <button
                type="button"
                class="cursor-pointer uppercase"
                aria-label={`Order ${model.ascending.value ? 'highest' : 'lowest'} first`}
                onClick={() => (model.ascending.value = !model.ascending.value)}
              >
                {model.metric.value?.name} {model.ascending.value ? '▲' : '▼'}
              </button>
            </th>
            {!series && (
              <th class={CELL} scope="col">
                Samples
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={r.groups.map((g) => g.id).join('|')}
              aria-current={r.followed ? 'true' : undefined}
              class={r.followed ? 'bg-brand-500/15 font-semibold' : undefined}
            >
              <td class={`${CELL} tabular-nums`}>{r.value === null ? '' : i + 1}</td>
              <td class={CELL}>
                {groupLabel(r.groups, '—')}
                {r.followed && <span class="ml-2 text-xs text-text-muted">followed</span>}
              </td>
              {series && (
                <td class={`${CELL} tabular-nums`}>{r.x === null ? '' : formatX(axis, r.x)}</td>
              )}
              <td class={`${CELL} tabular-nums`}>{fmt(r.value)}</td>
              {!series && <td class={`${CELL} tabular-nums`}>{r.samples ?? ''}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
