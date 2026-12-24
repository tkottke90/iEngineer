import { ALL_ALIASES, unitFor } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { Copy } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, DANGER_KEY } from '@/components/dialog';
import { MetricList, type ValueState } from '@/models/metric-list.model';
import type { EvalTarget, MetricSummary } from '@/services/metrics.service';
import { copyText } from '@/utilities/clipboard';
import { DataExplorerLayout } from './data-explorer-layout';
import {
  LiveMark,
  SessionForPickers,
  parseTarget,
  targetParams,
  useLiveSignals,
} from './metric-pickers';
import { formatValue } from './results/chart.utils';
import { SaveMetricDialog } from './save-metric-dialog';

type DialogState =
  | { kind: 'rename'; metric: MetricSummary }
  | { kind: 'delete'; metric: MetricSummary }
  | null;

const CELL = 'border-b border-border px-3 py-2 align-top';
/** `--tab` makes the title's tab blue: the green one means online or connected elsewhere. */
const PANEL = 'ht-plate flex flex-col gap-3 p-4 [--tab:var(--color-info-500)]';

/** A value as the list shows it: the number with its unit, a series' size and last point, or why there is none. */
export function valueText(metric: MetricSummary, state: ValueState | undefined): string {
  if (state === undefined) return '—';
  if (state === 'loading') return '…';
  if (state === 'error') return "Couldn't read";
  const field = metric.definition.field;
  const unit = field === 'lap_time' ? '' : unitFor(metric.definition.source, field);
  const star = state.partial ? '*' : '';
  if (state.points) {
    const last = state.points.at(-1);
    if (!last) return 'No data';
    return `${state.points.length} points · last ${formatValue(field, last.y)}${unit ? ` ${unit}` : ''}${star}`;
  }
  if (state.value === null) return 'No data';
  return `${formatValue(field, state.value)}${unit ? ` ${unit}` : ''}${star}`;
}

const shapeText = (m: MetricSummary) =>
  m.definition.shape === 'series' ? `series · ${m.definition.groupBy ?? 'lap'}` : 'value';

/**
 * `/data-explorer/metrics` (Docs/Specs/metric-builder.md §4): the caller's metrics and the built-ins, with each one's
 * template path and its value for their car now. Edit opens a metric in Explore; a built-in is copied to edit.
 */
export function MetricsPage() {
  const { route, path, query: url } = useLocation();
  const list = useMemo(() => new MetricList(), []);
  const dialog = useSignal<DialogState>(null);
  const copyError = useSignal<string | null>(null);

  useEffect(() => {
    void list.load({ session: url.session, target: parseTarget(url) });
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps -- the URL is read once; after that the page writes it

  useLiveSignals(list.live.value, (signal) => list.onSignal(signal));

  const metrics = list.metrics.value;
  const sessions = list.sessions.value;
  const session = list.session.value;
  const target = list.target.value;
  const mine = list.mine.value;
  const open = dialog.value;
  const close = () => (dialog.value = null);

  // The session and who the values are for live in the URL, so a link reopens the same view.
  const choose = (next: string, who: EvalTarget) => {
    void list.choose(next, who);
    const params = targetParams(next, next === session ? who : 'mine');
    route(params.length ? `${path}?${params.join('&')}` : path, true);
  };
  const fieldHref = (m: MetricSummary) => {
    const params = targetParams(session, target);
    return `/data-explorer/metrics/${m.id}${params.length ? `?${params.join('&')}` : ''}`;
  };
  const field = (m: MetricSummary) => (
    <a class={KEY} href={fieldHref(m)} aria-label={`${m.name} across the field`}>
      Field →
    </a>
  );

  const actions = (
    <>
      {sessions && sessions.length > 0 && (
        <SessionForPickers
          sessions={sessions}
          liveKey={list.liveKey.value}
          session={session}
          target={target}
          targets={list.targets.value}
          onChange={choose}
        />
      )}
      {list.live.value && <LiveMark />}
      <a href="/data-explorer" class={KEY}>
        + New metric
      </a>
    </>
  );

  return (
    <DataExplorerLayout page="metrics" actions={actions}>
      {list.error.value && (
        <p role="alert" class="m-0 mb-3 text-sm text-danger-500">
          {list.error}
        </p>
      )}
      {copyError.value && (
        <p role="alert" class="m-0 mb-3 text-sm text-danger-500">
          {copyError}
        </p>
      )}
      {metrics === null && !list.error.value && <p class="text-sm text-text-muted">Loading…</p>}
      {metrics !== null && (
        <div class="flex flex-col gap-6">
          <section aria-label="My metrics" class={PANEL}>
            <h2 class="ht-plate-title">My metrics · {mine.length} of 25</h2>
            {mine.length === 0 ? (
              <p class="m-0 text-sm text-text-muted">
                No metrics yet. Build a query in <a href="/data-explorer">Explore</a> and press Save
                as metric, or copy a built-in below.
              </p>
            ) : (
              <MetricTable
                metrics={mine}
                list={list}
                actions={(m) => (
                  <>
                    {field(m)}
                    <a class={KEY} href={`/data-explorer?metric=${m.id}`}>
                      Edit
                    </a>
                    <button
                      type="button"
                      class={KEY}
                      onClick={() => (dialog.value = { kind: 'rename', metric: m })}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      class={DANGER_KEY}
                      onClick={() => (dialog.value = { kind: 'delete', metric: m })}
                    >
                      Delete
                    </button>
                  </>
                )}
              />
            )}
          </section>
          <section aria-label="Built-in metrics" class={PANEL}>
            <h2 class="ht-plate-title">Built-in · read-only</h2>
            <MetricTable
              metrics={list.builtins.value}
              list={list}
              actions={(m) => (
                <>
                  {field(m)}
                  <button
                    type="button"
                    class={KEY}
                    onClick={async () => {
                      const outcome = await list.copy(m);
                      if (outcome.ok) route(`/data-explorer?metric=${outcome.value.id}`);
                      else copyError.value = outcome.message;
                    }}
                  >
                    Copy to mine
                  </button>
                </>
              )}
            />
          </section>
          <p class="ht-plate m-0 p-3 text-xs text-text-muted">
            <a href="/data-explorer/reference#overlay-metrics" class="underline hover:text-text">
              Aliases
            </a>
            : {ALL_ALIASES.join(' · ')} · <code>teammates</code> &nbsp;|&nbsp; * the open stint,
            still changing
          </p>
        </div>
      )}
      {open?.kind === 'rename' && (
        <SaveMetricDialog
          mode="rename"
          initial={{
            name: open.metric.name,
            slug: open.metric.slug ?? '',
            description: open.metric.description,
          }}
          taken={new Set(mine.flatMap((m) => (m.slug && m.id !== open.metric.id ? [m.slug] : [])))}
          onClose={close}
          onSubmit={async (values) => {
            const outcome = await list.rename(open.metric, values);
            if (outcome.ok) close();
            return outcome;
          }}
        />
      )}
      {open?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${open.metric.name}`}
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          onClose={close}
          onConfirm={async () => {
            const outcome = await list.remove(open.metric);
            if (outcome.ok) close();
            return outcome;
          }}
        >
          Delete <strong>{open.metric.name}</strong>? Templates that read{' '}
          <code>metrics.{open.metric.slug}</code> will show no value.
        </ConfirmDialog>
      )}
    </DataExplorerLayout>
  );
}

function MetricTable({
  metrics,
  list,
  actions,
}: {
  metrics: readonly MetricSummary[];
  list: MetricList;
  actions: (m: MetricSummary) => ComponentChildren;
}) {
  const values = list.values.value;
  const copy = (m: MetricSummary) => (
    <button
      type="button"
      class="cursor-pointer text-text-muted hover:text-text"
      aria-label={`Copy metrics.${m.slug}.player`}
      onClick={() => void copyText(`metrics.${m.slug}.player`)}
    >
      <Copy size={14} aria-hidden="true" />
    </button>
  );
  return (
    <>
      {/* A phone gets a card per metric: the table's value and action columns would sit off-screen. */}
      <ul class="m-0 flex list-none flex-col p-0 md:hidden" aria-label="Metrics">
        {metrics.map((m) => (
          <li
            key={m.id}
            class="flex flex-col gap-1 border-b border-border py-3 text-sm first:pt-0 last:border-b-0 last:pb-0"
          >
            <span class="font-semibold">{m.name}</span>
            {m.description && <span class="text-xs text-text-muted">{m.description}</span>}
            <span class="flex items-center gap-2 break-all">
              <code>metrics.{m.slug}.&lt;alias&gt;</code>
              {copy(m)}
            </span>
            <span class="text-xs text-text-muted">
              {shapeText(m)} ·{' '}
              <span class="tabular-nums text-text">{valueText(m, values.get(m.id))}</span>
            </span>
            <span class="mt-1 flex flex-wrap gap-2">{actions(m)}</span>
          </li>
        ))}
      </ul>
      <div class="hidden overflow-x-auto md:block">
        <table class="w-full text-sm">
          <thead class="text-left text-xs tracking-widest text-text-muted uppercase">
            <tr>
              <th class={CELL} scope="col">
                Name
              </th>
              <th class={CELL} scope="col">
                Template
              </th>
              <th class={CELL} scope="col">
                Shape
              </th>
              <th class={CELL} scope="col">
                Value
              </th>
              <th class={CELL} scope="col">
                <span class="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {metrics.map((m) => (
              <tr key={m.id} aria-label={m.name}>
                <td class={CELL}>
                  {m.name}
                  {m.description && <div class="text-xs text-text-muted">{m.description}</div>}
                </td>
                <td class={CELL}>
                  <span class="flex items-center gap-2">
                    <code>metrics.{m.slug}.&lt;alias&gt;</code>
                    {copy(m)}
                  </span>
                </td>
                <td class={CELL}>{shapeText(m)}</td>
                <td class={`${CELL} tabular-nums`}>{valueText(m, values.get(m.id))}</td>
                <td class={CELL}>
                  <span class="flex flex-wrap justify-end gap-2">{actions(m)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
