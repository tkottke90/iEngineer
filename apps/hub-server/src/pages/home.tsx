import { useAction, type StreamStatus } from 'hono-preact';
import { useState } from 'preact/hooks';
import type {
  CameraActionResult,
  DashboardDTO,
  LapRecord,
  PitRecommendation,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { serverActions, serverLoaders } from './home.server.js';
import {
  fmtAge,
  fmtFixed,
  fmtLapTime,
  fmtLitres,
  fmtTrend,
  outcomeLabel,
  outcomeTone,
} from '../dashboard/format.js';

// ── Small building blocks ───────────────────────────────────────────────────

function Dot({ tone, label }: { tone: 'ok' | 'warn' | 'bad' | 'idle'; label: string }) {
  return (
    <span class={`status status--${tone}`}>
      <span class="status__dot" aria-hidden="true" />
      {label}
    </span>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div class="stat">
      <span class="stat__label">{label}</span>
      <span class="stat__value">{value}</span>
      {hint && <span class="stat__hint">{hint}</span>}
    </div>
  );
}

function Card({
  title,
  children,
  wide,
  extra,
}: {
  title: string;
  children: preact.ComponentChildren;
  wide?: boolean;
  extra?: preact.ComponentChildren;
}) {
  return (
    <section class={`card${wide ? ' card--wide' : ''}`} aria-label={title}>
      <header class="card__header">
        <h2>{title}</h2>
        {extra}
      </header>
      {children}
    </section>
  );
}

// ── Sections ────────────────────────────────────────────────────────────────

function StatusBar({ d, stream }: { d: DashboardDTO; stream: StreamStatus }) {
  const c = d.connection;
  const clients = c.clients;
  return (
    <header class="topbar">
      <div class="topbar__brand">
        <img src="/assets/logo.svg" alt="" width={28} height={28} />
        <span>iEngineer Race Control</span>
        <a href="/overlays" class="note">
          Overlays
        </a>
        <a href="/metrics" class="note">
          Metrics
        </a>
        <a href="/explorer" class="note">
          Explorer
        </a>
      </div>
      <div class="topbar__status" role="status">
        <Dot
          tone={stream === 'open' ? 'ok' : 'warn'}
          label={stream === 'open' ? 'Live' : 'Reconnecting…'}
        />
        <Dot tone={c.redis ? 'ok' : 'bad'} label={c.redis ? 'Redis' : 'Redis down'} />
        <Dot
          tone={c.iracing === null ? 'idle' : c.iracing ? 'ok' : 'bad'}
          label={c.iracing === null ? 'iRacing ?' : c.iracing ? 'iRacing' : 'iRacing offline'}
        />
        <Dot
          tone={
            clients.length === 0 ? 'bad' : clients.some((p) => p.cameraSupported) ? 'ok' : 'warn'
          }
          label={
            clients.length === 0
              ? 'No racing client'
              : clients.length === 1
                ? `Client (${clients[0].platform})`
                : `${clients.length} racing clients`
          }
        />
        <Dot
          tone={!c.persistence ? 'idle' : c.persistence.healthy ? 'ok' : 'warn'}
          label={
            !c.persistence
              ? 'DB ?'
              : c.persistence.healthy
                ? 'Recording'
                : `DB degraded (${c.persistence.queued} queued, ${c.persistence.dropped} dropped)`
          }
        />
        {d.telemetry.stale && d.session && (
          <Dot tone="warn" label={`Stale ${fmtAge(d.telemetry.liveAgeMs)}`} />
        )}
      </div>
    </header>
  );
}

function SessionCard({ d }: { d: DashboardDTO }) {
  const s = d.session;
  if (!s) {
    return (
      <Card title="Session" wide>
        <p class="empty">Waiting for an active iRacing session…</p>
      </Card>
    );
  }
  return (
    <Card title="Session" wide extra={<span class="pill">{s.phase}</span>}>
      <div class="stats">
        <Stat label="Track" value={s.trackName} />
        <Stat label="Session" value={s.sessionType} />
        <Stat label="Car" value={s.carName} />
        <Stat label="Driver" value={s.driverName ?? '—'} />
        <Stat
          label="Remaining"
          value={
            s.lapsRemaining !== null
              ? `${s.lapsRemaining} laps`
              : s.timeRemaining !== null
                ? fmtLapTime(s.timeRemaining)
                : '—'
          }
        />
      </div>
    </Card>
  );
}

function TelemetryCard({ d }: { d: DashboardDTO }) {
  const t = d.telemetry;
  return (
    <Card
      title="Telemetry"
      extra={<span class={`age${t.stale ? ' age--stale' : ''}`}>{fmtAge(t.liveAgeMs)}</span>}
    >
      <div class="stats">
        <Stat label="Speed" value={fmtFixed(t.speedKph, 0, ' km/h')} />
        <Stat
          label="Gear"
          value={t.gear === null ? '—' : t.gear === 0 ? 'N' : t.gear === -1 ? 'R' : String(t.gear)}
        />
        <Stat
          label="Lap"
          value={fmtFixed(t.lap, 0)}
          hint={t.lapDistPct === null ? undefined : `${(t.lapDistPct * 100).toFixed(0)}%`}
        />
        <Stat
          label="Position"
          value={t.position ? `P${t.position}` : '—'}
          hint={t.classPosition ? `class P${t.classPosition}` : undefined}
        />
        <Stat label="Δ best" value={fmtFixed(t.lapDeltaToBest, 2, ' s')} />
        <Stat label="Incidents" value={fmtFixed(t.incidents, 0, 'x')} />
      </div>
      <div class="pedals" aria-label="Pedals">
        <div class="bar bar--throttle" style={{ width: `${(t.throttle ?? 0) * 100}%` }} />
        <div class="bar bar--brake" style={{ width: `${(t.brake ?? 0) * 100}%` }} />
      </div>
      {t.onPitRoad && <p class="banner banner--warn">On pit road</p>}
    </Card>
  );
}

function FuelCard({ s }: { s: StrategySnapshot | null }) {
  const f = s?.fuel;
  return (
    <Card
      title="Fuel"
      extra={f && <span class={`pill pill--${f.confidence}`}>confidence: {f.confidence}</span>}
    >
      {!f ? (
        <p class="empty">No fuel data yet.</p>
      ) : (
        <>
          {f.tankCapacity && f.level !== null && (
            <div class="gauge" aria-label="Fuel level">
              <div
                class="gauge__fill"
                style={{ width: `${Math.min(100, (f.level / f.tankCapacity) * 100)}%` }}
              />
            </div>
          )}
          <div class="stats">
            <Stat
              label="Level"
              value={fmtLitres(f.level)}
              hint={f.tankCapacity ? `of ${fmtLitres(f.tankCapacity)}` : undefined}
            />
            <Stat
              label="Per lap (avg)"
              value={fmtLitres(f.perLapAverage, 2)}
              hint={`last ${fmtLitres(f.perLapLast, 2)}`}
            />
            <Stat label="Laps of fuel" value={fmtFixed(f.lapsOfFuel, 1)} />
            <Stat
              label="Race laps left"
              value={fmtFixed(f.raceLapsRemaining, 0)}
              hint={f.raceLapsEstimated ? 'estimated from time' : undefined}
            />
          </div>
          <p class="note">
            Based on {f.validLaps} green-flag lap{f.validLaps === 1 ? '' : 's'}.
          </p>
        </>
      )}
    </Card>
  );
}

function PitCard({ s }: { s: StrategySnapshot | null }) {
  const rec: PitRecommendation | undefined = s?.pit.recommendation;
  const svc = s?.pit.service;
  const stop = s?.pit.lastStop;
  return (
    <Card title="Pit strategy" extra={<span class="note">advisory</span>}>
      {!rec ? (
        <p class="empty">No strategy yet.</p>
      ) : (
        <>
          {rec.fuelNeeded === null ? (
            <p class="banner banner--idle">Insufficient data for a recommendation.</p>
          ) : rec.canFinishWithoutStop ? (
            <p class="banner banner--ok">
              Can finish without stopping — {fmtFixed(rec.marginLaps, 1)} laps spare
            </p>
          ) : (
            <p class={`banner ${rec.needsAdditionalStops ? 'banner--bad' : 'banner--warn'}`}>
              Add {fmtLitres(rec.suggestedAdd, 1)} at the next stop
              {rec.needsAdditionalStops ? ' (full tank — another stop needed)' : ''}
            </p>
          )}
          <div class="stats">
            <Stat
              label="Fuel needed"
              value={fmtLitres(rec.fuelNeeded, 1)}
              hint={`incl. ${rec.safetyMarginLaps} lap margin`}
            />
            <Stat label="Pit menu fuel" value={fmtLitres(svc?.pitSvFuel ?? null, 1)} />
            <Stat
              label="Tyres"
              value={
                svc?.tiresRequested
                  ? Object.entries(svc.tiresRequested)
                      .filter(([, on]) => on)
                      .map(([k]) => k.toUpperCase())
                      .join(' ') || 'none'
                  : '—'
              }
            />
            <Stat
              label="Repairs"
              value={svc?.repairLeft ? `${svc.repairLeft.toFixed(0)} s` : 'none'}
              hint={svc?.optRepairLeft ? `+${svc.optRepairLeft.toFixed(0)} s optional` : undefined}
            />
          </div>
          {(rec.assumptions.length > 0 || rec.missing.length > 0) && (
            <details class="assumptions" open={rec.missing.length > 0}>
              <summary>Inputs &amp; assumptions</summary>
              <ul>
                {rec.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
                {rec.missing.map((m) => (
                  <li key={m} class="missing">
                    Missing: {m}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {stop && (
            <p class="note">
              Last stop: lap {stop.lap}, {stop.durationS.toFixed(1)} s on pit road
              {stop.fuelAdded ? `, +${stop.fuelAdded.toFixed(1)} L` : ''}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

function LapsCard({ s }: { s: StrategySnapshot | null }) {
  const stats = s?.lapStats;
  const laps: LapRecord[] = s ? [...s.laps].reverse().slice(0, 12) : [];
  return (
    <Card title="Laps" wide>
      <div class="stats">
        <Stat label="Last" value={fmtLapTime(stats?.last ?? null)} />
        <Stat label="Best" value={fmtLapTime(stats?.best ?? null)} />
        <Stat
          label="Average"
          value={fmtLapTime(stats?.average ?? null)}
          hint={stats ? `${stats.validCount} clean laps` : undefined}
        />
        <Stat label="Trend" value={fmtTrend(stats?.trendPerLap ?? null)} hint="last 5 clean laps" />
      </div>
      {laps.length === 0 ? (
        <p class="empty">No completed laps yet.</p>
      ) : (
        <div class="table-wrap">
          <table class="laps">
            <thead>
              <tr>
                <th scope="col">Lap</th>
                <th scope="col">Time</th>
                <th scope="col">Fuel used</th>
                <th scope="col">Counted</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {laps.map((l) => (
                <tr key={l.lap} class={l.validForPace ? '' : 'muted'}>
                  <td>{l.lap}</td>
                  <td>{fmtLapTime(l.lapTime)}</td>
                  <td>{fmtLitres(l.fuelUsed, 2)}</td>
                  <td>
                    {[l.validForPace && 'pace', l.validForFuel && 'fuel']
                      .filter(Boolean)
                      .join(' + ') || '—'}
                  </td>
                  <td>{l.exclusions.map((e) => e.replace('_', ' ')).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function CameraCard({ d }: { d: DashboardDTO }) {
  const cam = d.camera;
  const [carNumber, setCarNumber] = useState<string>('');
  const [targetId, setTargetId] = useState<string>('');
  const [result, setResult] = useState<CameraActionResult | null>(null);
  const { mutate, pending } = useAction(serverActions.switchCamera);
  const switchTo = async (car: string, group: number) => {
    const r = await mutate({ targetClientId: target?.clientId, carNumber: car, group, camera: 0 });
    setResult(
      r.ok && r.data
        ? (r.data as CameraActionResult)
        : {
            id: null,
            targetClientId: target?.clientId ?? null,
            outcome: 'error',
            reason: r.ok ? 'empty response' : r.error.message,
            carNumber: car,
            group,
            camera: 0,
            at: Date.now(),
          },
    );
  };
  // The client to command: the one picked, else the first that can take a command.
  const target =
    cam.clients.find((c) => c.clientId === targetId) ??
    cam.clients.find((c) => c.available) ??
    cam.clients[0];
  const current = target?.current ?? null;
  const targetBlocked = target && !target.available ? target.reason : null;
  const selectedCar =
    carNumber ||
    current?.carNumber ||
    cam.cars.find((c) => c.isPlayer)?.carNumber ||
    cam.cars[0]?.carNumber ||
    '';
  const shown = result ?? cam.lastCommand;

  return (
    <Card
      title="Camera"
      wide
      extra={
        current && (
          <span class="note">
            On #{current.carNumber ?? `idx ${current.carIdx}`} ·{' '}
            {current.groupName ?? `group ${current.group}`}
          </span>
        )
      }
    >
      {!cam.available && <p class="banner banner--idle">{cam.reason}</p>}
      {cam.available && targetBlocked && <p class="banner banner--idle">{targetBlocked}</p>}
      {target?.inCar && (
        <p class="banner banner--idle">
          This client's driver is in the car; it will refuse a switch if it is set to.
        </p>
      )}
      <div class="camera">
        {cam.clients.length > 1 && (
          <label class="camera__car">
            Client
            <select
              value={target?.clientId ?? ''}
              onChange={(e) => setTargetId((e.target as HTMLSelectElement).value)}
            >
              {cam.clients.map((c) => (
                <option key={c.clientId} value={c.clientId}>
                  {c.clientId.slice(0, 8)} ({c.platform}){c.inCar ? ' · driving' : ''}
                  {c.available ? '' : ' · unavailable'}
                </option>
              ))}
            </select>
          </label>
        )}
        <label class="camera__car">
          Car
          <select
            value={selectedCar}
            disabled={cam.cars.length === 0}
            onChange={(e) => setCarNumber((e.target as HTMLSelectElement).value)}
          >
            {cam.cars.map((c) => (
              <option key={c.carIdx} value={c.carNumber}>
                {c.position ? `P${c.position} ` : ''}#{c.carNumber} {c.driverName}
                {c.isPlayer ? ' (you)' : ''}
              </option>
            ))}
          </select>
        </label>
        <div class="camera__groups" role="group" aria-label="Camera groups">
          {cam.groups.map((g) => {
            const active = current?.group === g.group_num && current?.carNumber === selectedCar;
            return (
              <button
                key={g.group_num}
                type="button"
                class={`btn${active ? ' btn--active' : ''}`}
                aria-pressed={active}
                disabled={!cam.available || !target?.available || pending || !selectedCar}
                onClick={() => void switchTo(selectedCar, g.group_num)}
              >
                {g.group_name}
              </button>
            );
          })}
        </div>
      </div>
      <p
        class={`camera__result tone--${pending ? 'idle' : shown ? outcomeTone(shown.outcome) : 'idle'}`}
        aria-live="polite"
      >
        {pending
          ? 'Sending…'
          : shown
            ? `${outcomeLabel(shown.outcome)} — #${shown.carNumber}, group ${shown.group}${shown.reason ? ` (${shown.reason})` : ''}`
            : 'Pick a car and a camera group.'}
      </p>
    </Card>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────

function Dashboard({ d, status }: { d: DashboardDTO; status: StreamStatus }) {
  return (
    <div class="dashboard">
      <StatusBar d={d} stream={status} />
      <div class="grid">
        <SessionCard d={d} />
        <TelemetryCard d={d} />
        <FuelCard s={d.strategy} />
        <PitCard s={d.strategy} />
        <LapsCard s={d.strategy} />
        <CameraCard d={d} />
      </div>
    </div>
  );
}

const DashboardView = serverLoaders.dashboard.View<DashboardDTO | null>(
  ({ data, status }) =>
    data ? <Dashboard d={data} status={status} /> : <p class="empty">Connecting to the hub…</p>,
  {
    initial: null,
    reduce: (_prev, next) => next,
    fallback: <p class="empty">Connecting to the hub…</p>,
  },
);

export default function HomePage() {
  return <DashboardView />;
}
