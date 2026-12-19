import { useLocation } from 'preact-iso';
import { useState } from 'preact/hooks';
import type { ExplorerPointKey, ExplorerSlice } from '@iracing-engineer/types';
import { Chart } from './Chart.js';
import {
  emptyLines,
  entitiesOf,
  entityOf,
  formatPoint,
  lineLabel,
  POINT_LABELS,
  visiblePoints,
} from './model.js';
import { serverLoaders } from './index.server.js';

const POINT_ORDER: ExplorerPointKey[] = [
  'lap_time',
  'fuel_used',
  'position',
  'class_position',
  'gap_to_leader',
  'gap_ahead',
  'gap_behind',
];

const sessionLabel = (s: ExplorerSlice['sessions'][number]): string =>
  `${s.trackName ?? 'Unknown track'} · ${s.sessionType ?? 'session'} · ${new Date(s.startedAt).toLocaleString()}`;

function Explorer({ slice, status }: { slice: ExplorerSlice | null; status: string }) {
  const loc = useLocation();
  const [showFlagged, setShowFlagged] = useState(false);
  const [classFilter, setClassFilter] = useState<string>('');
  if (!slice) return <p class="note">Connecting…</p>;

  const q = (loc.searchParams ?? {}) as Record<string, string | undefined>;
  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...patch })) if (v) next.set(k, v);
    loc.route(`/explorer${next.size ? `?${next}` : ''}`);
  };

  const sessionKey = slice.sessionKey ?? '';
  const classes = [
    ...new Map(
      slice.cars
        .filter((c) => c.carClassId !== null)
        .map((c) => [String(c.carClassId), c.carClassName ?? `class ${c.carClassId}`]),
    ),
  ];
  const cars = slice.cars.filter((c) => !classFilter || String(c.carClassId) === classFilter);
  const selectedDrivers = new Set(q.drivers?.split(',') ?? []);
  const driverChoices = slice.drivers.filter((d) =>
    d.carIdxs.some((i) => slice.selectedCars.includes(i)),
  );
  const isGap = slice.point === 'gap_ahead' || slice.point === 'gap_behind';
  const entities = entitiesOf(slice);

  return (
    <div class="explorer">
      <div class="overlay-create explorer__controls">
        <label>
          Session
          <select
            value={sessionKey}
            onChange={(e) =>
              go({ session: e.currentTarget.value, cars: null, drivers: null, metric: null })
            }
          >
            {slice.sessions.map((s) => (
              <option key={s.sessionKey} value={s.sessionKey}>
                {s.sessionKey === slice.liveSessionKey ? 'LIVE · ' : ''}
                {sessionLabel(s)}
              </option>
            ))}
            {!slice.sessions.some((s) => s.sessionKey === sessionKey) && sessionKey && (
              <option value={sessionKey}>{sessionKey}</option>
            )}
          </select>
        </label>
        <label>
          Data point
          <select
            value={slice.point}
            onChange={(e) => go({ point: e.currentTarget.value, metric: null })}
          >
            {POINT_ORDER.map((p) => (
              <option key={p} value={p}>
                {POINT_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Axis
          <select value={slice.axis} onChange={(e) => go({ axis: e.currentTarget.value })}>
            <option value="session">Whole session (lap)</option>
            <option value="stint">Compare stints (lap in stint)</option>
          </select>
        </label>
        {isGap && (
          <label>
            Order
            <select value={slice.scope} onChange={(e) => go({ scope: e.currentTarget.value })}>
              <option value="overall">Overall</option>
              <option value="class">In class</option>
            </select>
          </label>
        )}
        {slice.metrics.length > 0 && (
          <label>
            Metric line
            <select
              value={q.metric ?? ''}
              onChange={(e) => go({ metric: e.currentTarget.value || null })}
            >
              <option value="">None</option>
              {slice.metrics.map((m) => (
                <option key={m.id} value={String(m.id)}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label class="explorer__check">
          <input
            type="checkbox"
            checked={showFlagged}
            onChange={(e) => setShowFlagged(e.currentTarget.checked)}
          />
          Show in, out and invalid laps
        </label>
      </div>

      <div class="overlay-create explorer__controls">
        {classes.length > 1 && (
          <label>
            Class
            <select value={classFilter} onChange={(e) => setClassFilter(e.currentTarget.value)}>
              <option value="">All</option>
              {classes.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Cars (ctrl/cmd-click for several)
          <select
            multiple
            size={6}
            onChange={(e) =>
              go({
                cars: Array.from(e.currentTarget.selectedOptions, (o) => o.value).join(',') || null,
              })
            }
          >
            {cars.map((c) => (
              <option
                key={c.carIdx}
                value={String(c.carIdx)}
                selected={slice.selectedCars.includes(c.carIdx)}
              >
                #{c.carNumber ?? c.carIdx} {c.teamName ?? ''}{' '}
                {c.carClassName ? `(${c.carClassName})` : ''}
              </option>
            ))}
          </select>
        </label>
        {driverChoices.length > 0 && (
          <label>
            Drivers (none = all)
            <select
              multiple
              size={6}
              onChange={(e) =>
                go({
                  drivers:
                    Array.from(e.currentTarget.selectedOptions, (o) => o.value).join(',') || null,
                })
              }
            >
              {driverChoices.map((d) => (
                <option
                  key={d.driverId}
                  value={d.driverId}
                  selected={selectedDrivers.has(d.driverId)}
                >
                  {d.driverName ?? d.driverId}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <p class="explorer__status">
        {slice.live ? 'Live' : 'Completed session'}
        {slice.live && status !== 'open' && ' · reconnecting'}
        {slice.stale && (
          <span class="pill pill--warn">
            {' '}
            Stale: last good data from{' '}
            {slice.builtAt && new Date(slice.builtAt).toLocaleTimeString()}
          </span>
        )}
        {slice.builtAt &&
          !slice.stale &&
          ` · updated ${new Date(slice.builtAt).toLocaleTimeString()}`}
      </p>

      {slice.state === 'unavailable' && (
        <p class="banner banner--warn">Explorer data is unavailable (database not reachable).</p>
      )}
      {slice.state === 'empty' && <p class="empty">No session data yet.</p>}

      {slice.state === 'ok' && (
        <>
          <Chart slice={slice} showFlagged={showFlagged} />
          <ul class="explorer__legend">
            {[...entities.values()].map((e) => (
              <li key={e.key}>
                <span
                  class="explorer__swatch"
                  style={{
                    background:
                      e.slot === null ? 'var(--series-other)' : `var(--series-${e.slot + 1})`,
                  }}
                />
                {e.label}
              </li>
            ))}
          </ul>
          {emptyLines(slice, showFlagged).length > 0 && (
            <p class="note">
              No data:{' '}
              {emptyLines(slice, showFlagged)
                .map((l) => lineLabel(slice, l))
                .join(', ')}
              .
            </p>
          )}
          {slice.hiddenLines > 0 && (
            <p class="note">
              {slice.hiddenLines} older stint lines hidden.{' '}
              <button
                class="btn"
                onClick={() => go({ lines: String(slice.lines.length + slice.hiddenLines) })}
              >
                Show all
              </button>
            </p>
          )}
          {slice.metricNote && <p class="note">Metric: {slice.metricNote}.</p>}
          {slice.metricLines.some((m) => m.partial) && (
            <p class="note">* includes the open stint, so the value can still change.</p>
          )}
          <details class="explorer__table">
            <summary>Table view</summary>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Points</th>
                    <th>No data</th>
                    <th>Min</th>
                    <th>Max</th>
                    <th>Latest</th>
                  </tr>
                </thead>
                <tbody>
                  {slice.lines.map((l) => {
                    const pts = visiblePoints(l, true);
                    const ys = pts.map((p) => p.y).filter((v): v is number => v !== null);
                    return (
                      <tr key={l.id} data-entity={entityOf(slice, l)}>
                        <td>{lineLabel(slice, l)}</td>
                        <td>{ys.length}</td>
                        <td>{pts.length - ys.length}</td>
                        <td>{formatPoint(slice.point, ys.length ? Math.min(...ys) : null)}</td>
                        <td>{formatPoint(slice.point, ys.length ? Math.max(...ys) : null)}</td>
                        <td>{formatPoint(slice.point, ys.length ? ys[ys.length - 1] : null)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}

const Live = serverLoaders.explorer.View<ExplorerSlice | null>(
  ({ data, status }) => <Explorer slice={data} status={status} />,
  { initial: null, reduce: (_prev, next) => next, fallback: <p class="note">Connecting…</p> },
);

export default function ExplorerPage() {
  // One root element: a fragment here hydrates into a duplicate of the server output.
  return (
    <div>
      <header class="topbar">
        <div class="topbar__brand">
          <strong>Session explorer</strong>
          <a href="/" class="note">
            ← Race control
          </a>
          <a href="/metrics" class="note">
            Metrics
          </a>
        </div>
      </header>
      <Live />
    </div>
  );
}
