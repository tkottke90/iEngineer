import type { DashboardDTO } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { StatusTag } from '@/components/layout/status-tags';
import { liveState, type TagState } from '@/dashboard/status';
import type { DashboardSnapshot } from '@/models/live-state.model';
import { LOGIN_URL, UnauthorizedError } from '@/services/api';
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

export function PlayerCar({ snapshot }: { snapshot: DashboardSnapshot }) {
  const { data: dashboard, status, error } = snapshot;

  if (!dashboard) {
    if (status === 'loading') {
      return (
        <Plate state="off">
          <Message>Connecting to the server…</Message>
        </Plate>
      );
    }
    if (error instanceof UnauthorizedError) {
      return (
        <Plate state="alert">
          <Message>
            Sign-in failed.{' '}
            <a
              href={LOGIN_URL}
              class="rounded-theme-sm text-brand-500 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
            >
              Try again
            </a>
          </Message>
        </Plate>
      );
    }
    return (
      <Plate state="alert">
        <Message>Can't reach the server. Retrying…</Message>
      </Plate>
    );
  }

  // The last snapshot stays on screen while the server is unreachable, marked so it is not read as current.
  const unreachable = status === 'error';
  const state: TagState = unreachable ? 'alert' : dashboard.session ? liveState(dashboard) : 'off';
  const tag = unreachable ? (
    <StatusTag state="alert">
      {error instanceof UnauthorizedError ? 'Signed out' : 'Server unreachable'}
    </StatusTag>
  ) : state === 'alert' ? (
    <StatusTag state="alert">
      Stale ·{' '}
      <span class="normal-case">{Math.round((dashboard.telemetry.liveAgeMs ?? 0) / 1000)}s</span>
    </StatusTag>
  ) : null;

  return (
    <Plate state={state} tag={tag}>
      <Readouts dashboard={dashboard} dim={state === 'alert'} />
    </Plate>
  );
}

function Plate({
  state,
  tag,
  children,
}: {
  state: TagState;
  tag?: ComponentChildren;
  children: ComponentChildren;
}) {
  return (
    <section aria-labelledby="player-car-title" class={cn('ht-plate', EDGE[state])}>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="player-car-title" class="ht-plate-title">
          Player car
        </h2>
        {tag}
      </div>
      {children}
    </section>
  );
}

function Message({ children }: { children: ComponentChildren }) {
  return <p class="mt-3 text-text-muted">{children}</p>;
}

function Readouts({ dashboard, dim }: { dashboard: DashboardDTO; dim: boolean }) {
  const { session, telemetry } = dashboard;
  if (!session) {
    return <Message>No session. Waiting for a racing client to publish telemetry.</Message>;
  }

  return (
    <>
      <p class="mt-3 mb-4">
        <span class="text-text-muted">Driver · </span>
        {session.driverName ?? UNKNOWN}
      </p>
      {/* Dimmed readouts: the counter reads its lime from the token, so it is set on the element. */}
      <dl
        class={cn(
          'flex flex-wrap gap-x-6 gap-y-4',
          dim && '[&_theme-counter]:[--color-brand-500:var(--color-text-muted)]',
        )}
      >
        <Readout value={show(telemetry.position, (n) => `P${n}`)} label="Position" />
        <Readout value={show(telemetry.lap)} label="Lap" />
        <Readout
          value={show(telemetry.fuelLevel, (n) => n.toFixed(1))}
          label={
            telemetry.fuelPct === null
              ? 'Fuel L'
              : `Fuel L · ${Math.round(telemetry.fuelPct * 100)}%`
          }
        />
      </dl>
    </>
  );
}

function Readout({ value, label }: { value: string; label: string }) {
  return (
    <div class="flex flex-col items-start gap-1.5">
      <dt class="order-last text-xs font-semibold tracking-[0.1em] text-text-muted uppercase">
        {label}
      </dt>
      <dd class="m-0">
        <theme-counter value={value} label={`${label}: ${value === UNKNOWN ? 'unknown' : value}`} />
      </dd>
    </div>
  );
}
