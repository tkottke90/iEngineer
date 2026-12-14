import type { DashboardDTO } from '@iracing-engineer/types';
import { StatusTag } from '@/components/layout/status-tags';
import { liveState } from '@/dashboard/status';
import { cn } from '@/utilities/cn';

const UNKNOWN = '—';

// Unknown is a dash, never 0 (Docs/Specs/unknown-is-null.md).
function show(value: number | null, format: (n: number) => string = String): string {
  return value === null ? UNKNOWN : format(value);
}

const EDGE = {
  on: '[--edge:var(--color-brand-500)]',
  alert: '[--edge:var(--color-danger-500)]',
  off: '',
} as const;

export function PlayerCar({ dashboard }: { dashboard: DashboardDTO }) {
  const { session, telemetry } = dashboard;
  const state = session ? liveState(dashboard) : 'off';

  return (
    <section aria-labelledby="player-car-title" class={cn('ht-plate', EDGE[state])}>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="player-car-title" class="ht-plate-title">
          Player car
        </h2>
        {state === 'alert' && (
          <StatusTag state="alert">
            Stale · <span class="normal-case">{Math.round((telemetry.liveAgeMs ?? 0) / 1000)}s</span>
          </StatusTag>
        )}
      </div>

      {session ? (
        <>
          <p class="mt-3 mb-4">
            <span class="text-text-muted">Driver · </span>
            {session.driverName ?? UNKNOWN}
          </p>
          {/* Stale readouts dim: the counter reads its lime from the token, set on the element. */}
          <dl class={cn('flex flex-wrap gap-x-6 gap-y-4', state === 'alert' && '[&_theme-counter]:[--color-brand-500:var(--color-text-muted)]')}>
            <Readout
              value={show(telemetry.position, (n) => `P${n}`)}
              label="Position"
            />
            <Readout value={show(telemetry.lap)} label="Lap" />
            <Readout
              value={show(telemetry.fuelLevel, (n) => n.toFixed(1))}
              label={telemetry.fuelPct === null ? 'Fuel L' : `Fuel L · ${Math.round(telemetry.fuelPct * 100)}%`}
            />
          </dl>
        </>
      ) : (
        <p class="mt-3 text-text-muted">No session. Waiting for a racing client to publish telemetry.</p>
      )}
    </section>
  );
}

function Readout({ value, label }: { value: string; label: string }) {
  return (
    <div class="flex flex-col items-start gap-1.5">
      <dt class="order-last text-xs font-semibold tracking-[0.1em] text-text-muted uppercase">{label}</dt>
      <dd class="m-0">
        <theme-counter value={value} label={`${label}: ${value === UNKNOWN ? 'unknown' : value}`} />
      </dd>
    </div>
  );
}
