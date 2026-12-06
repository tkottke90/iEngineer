import { useEffect, useRef, useState } from 'preact/hooks';
import { formatValue } from '../../metrics/format.js';
import type { SessionTargets } from '../../metrics/queries.js';
import type { MetricDefinition, MetricResult, MetricRow } from '../../metrics/types.js';
import { SOURCES } from '../../metrics/whitelist.js';
import { serverLoaders } from './index.server.js';

type Answer = MetricResult | { error: string };

async function evaluateOne(
  metricId: number,
  sessionKey: string,
  target: { car?: number; driver?: string },
): Promise<Answer> {
  const q = new URLSearchParams({ session: sessionKey });
  if (target.car !== undefined) q.set('car', String(target.car));
  if (target.driver !== undefined) q.set('driver', target.driver);
  try {
    const res = await fetch(`/api/metrics/${metricId}/evaluate?${q}`);
    const body = (await res.json()) as MetricResult & { error?: string };
    return res.ok ? body : { error: body.error ?? `HTTP ${res.status}` };
  } catch (err) {
    return { error: String(err) };
  }
}

function Value({ def, a }: { def: MetricDefinition; a: Answer | undefined }) {
  if (!a) return <span class="note">…</span>;
  if ('error' in a) return <span class="note">{a.error}</span>;
  if (a.status === 'no_data') return <span class="note">no data</span>;
  return (
    <>
      <strong>{formatValue(def, a.value)}</strong>
      <span class="note"> · {a.samples} samples</span>
      {a.partial && (
        <span class="note" title="The stint in progress contributed, so this can still change">
          {' '}
          · in progress
        </span>
      )}
    </>
  );
}

const sessionLabel = (s: { sessionKey: string; trackName: string | null; startedAt: string }) =>
  `${s.trackName ?? 'Unknown track'} · ${new Date(s.startedAt).toLocaleString()}`;

const MetricsView = serverLoaders.default.View(
  () => {
    const { ready, metrics, sessions, live } = serverLoaders.default.useData();
    const [sessionKey, setSessionKey] = useState<string>(live ?? sessions[0]?.sessionKey ?? '');
    const [metric, setMetric] = useState<MetricRow | undefined>(metrics[0]);
    const [targets, setTargets] = useState<SessionTargets | null>(null);
    const [pick, setPick] = useState<string>(''); // "car:3" | "driver:<id>"
    const [one, setOne] = useState<Answer | undefined>();
    const [rows, setRows] = useState<Record<string, Answer>>({});
    const [auto, setAuto] = useState(false);
    const [tick, setTick] = useState(0);
    const latest = useRef(0);

    useEffect(() => {
      if (!sessionKey) return;
      let stale = false;
      setTargets(null);
      fetch(`/api/metrics/sessions/${encodeURIComponent(sessionKey)}/targets`)
        .then((r) => r.json() as Promise<SessionTargets>)
        .then((t) => !stale && setTargets(t))
        .catch(() => !stale && setTargets({ cars: [], drivers: [] }));
      return () => {
        stale = true;
      };
    }, [sessionKey]);

    useEffect(() => {
      if (!auto || sessionKey !== live) return;
      const id = setInterval(() => setTick((t) => t + 1), 5000);
      return () => clearInterval(id);
    }, [auto, sessionKey, live]);

    const metricId = metric?.id;
    const metricSource = metric?.definition.source;

    // One target, and the whole field for the same metric, whenever the inputs change.
    useEffect(() => {
      if (metricId === undefined || !metricSource || !sessionKey || !targets) return;
      const run = ++latest.current;
      const hasCar = SOURCES[metricSource].hasCar;
      const [kind, ...rest] = pick.split(':');
      const value = rest.join(':');
      if (kind === 'car' || kind === 'driver') {
        evaluateOne(
          metricId,
          sessionKey,
          kind === 'car' ? { car: Number(value) } : { driver: value },
        ).then((a) => run === latest.current && setOne(a));
      } else setOne(undefined);

      const items = hasCar
        ? targets.cars.map((c) => ({ key: `car:${c.carIdx}`, target: { car: c.carIdx } }))
        : targets.drivers.map((d) => ({
            key: `driver:${d.driverId}`,
            target: { driver: d.driverId },
          }));
      setRows({});
      (async () => {
        for (let i = 0; i < items.length; i += 4) {
          const batch = items.slice(i, i + 4);
          const answers = await Promise.all(
            batch.map((it) => evaluateOne(metricId, sessionKey, it.target)),
          );
          if (run !== latest.current) return;
          setRows((r) => ({
            ...r,
            ...Object.fromEntries(batch.map((it, j) => [it.key, answers[j]])),
          }));
        }
      })();
    }, [metricId, metricSource, sessionKey, targets, pick, tick]);

    const def = metric?.definition;
    const byDriver = def ? !SOURCES[def.source].hasCar : false;
    const sessionOptions = sessions.some((s) => s.sessionKey === sessionKey)
      ? sessions
      : [
          ...(sessionKey
            ? [{ sessionKey, trackName: 'Live session', startedAt: new Date().toISOString() }]
            : []),
          ...sessions,
        ];

    return (
      <div class="overlays">
        <header class="topbar">
          <div class="topbar__brand">
            <img src="/assets/logo.svg" alt="" width={28} height={28} />
            <span>Metrics</span>
            <a href="/metrics/manage" class="note">
              Manage metrics
            </a>
          </div>
          <a href="/" class="note">
            ← Race control
          </a>
        </header>
        {!ready ? (
          <p class="banner banner--idle">Metrics are unavailable (is PostgreSQL up?).</p>
        ) : !metric ? (
          <p class="empty">No metrics defined yet.</p>
        ) : (
          <>
            <section class="card card--wide">
              <header class="card__header">
                <h2>Evaluate</h2>
              </header>
              <div class="overlay-create">
                <label>
                  Session
                  <select
                    value={sessionKey}
                    onChange={(e) => setSessionKey((e.target as HTMLSelectElement).value)}
                  >
                    {sessionOptions.map((s) => (
                      <option key={s.sessionKey} value={s.sessionKey}>
                        {s.sessionKey === live ? 'Live · ' : ''}
                        {sessionLabel(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Metric
                  <select
                    value={metric.id}
                    onChange={(e) =>
                      setMetric(
                        metrics.find((m) => m.id === Number((e.target as HTMLSelectElement).value)),
                      )
                    }
                  >
                    {metrics.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {byDriver ? 'Driver' : 'Car or driver'}
                  <select
                    value={pick}
                    onChange={(e) => setPick((e.target as HTMLSelectElement).value)}
                  >
                    <option value="">—</option>
                    {!byDriver && (
                      <optgroup label="Cars">
                        {(targets?.cars ?? []).map((c) => (
                          <option key={c.carIdx} value={`car:${c.carIdx}`}>
                            #{c.carNumber ?? c.carIdx} {c.teamName ?? ''}{' '}
                            {c.carClassName ? `(${c.carClassName})` : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Drivers">
                      {(targets?.drivers ?? []).map((d) => (
                        <option key={d.driverId} value={`driver:${d.driverId}`}>
                          {d.driverName ?? d.driverId}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
                <button type="button" class="btn" onClick={() => setTick((t) => t + 1)}>
                  Refresh
                </button>
                {sessionKey === live && (
                  <label>
                    <span>
                      <input
                        type="checkbox"
                        checked={auto}
                        onChange={(e) => setAuto((e.target as HTMLInputElement).checked)}
                      />{' '}
                      Every 5 s
                    </span>
                  </label>
                )}
              </div>
              {metric.description && <p class="note">{metric.description}</p>}
              {pick && def && (
                <p>
                  <Value def={def} a={one} />
                </p>
              )}
            </section>
            <section class="card card--wide">
              <header class="card__header">
                <h2>{byDriver ? 'Every driver' : 'Every car'}</h2>
                <span class="note">{metric.name}</span>
              </header>
              {!targets ? (
                <p class="empty">Loading…</p>
              ) : (
                <div class="table-wrap">
                  <table class="laps">
                    <thead>
                      <tr>
                        <th scope="col">{byDriver ? 'Driver' : 'Car'}</th>
                        <th scope="col">Class</th>
                        <th scope="col">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byDriver
                        ? targets.drivers.map((d) => (
                            <tr key={d.driverId}>
                              <td>{d.driverName ?? d.driverId}</td>
                              <td />
                              <td>{def && <Value def={def} a={rows[`driver:${d.driverId}`]} />}</td>
                            </tr>
                          ))
                        : targets.cars.map((c) => (
                            <tr key={c.carIdx}>
                              <td>
                                #{c.carNumber ?? c.carIdx} {c.teamName ?? ''}
                              </td>
                              <td>{c.carClassName ?? '—'}</td>
                              <td>{def && <Value def={def} a={rows[`car:${c.carIdx}`]} />}</td>
                            </tr>
                          ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    );
  },
  { fallback: <p class="empty">Loading…</p> },
);

export default function MetricsPage() {
  return <MetricsView />;
}
