import type { DashboardDTO } from '@iracing-engineer/types';
import { useComputed, type ReadonlySignal } from '@preact/signals';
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

type Edge = string | ReadonlySignal<string>;
const plateClass = (state: TagState) => cn('ht-plate', EDGE[state]);

export function PlayerCar({ snapshot }: { snapshot: ReadonlySignal<DashboardSnapshot> }) {
  const phase = useComputed(() => {
    const { data, status, error } = snapshot.value;
    if (data) return 'data';
    if (status === 'loading') return 'connecting';
    return error instanceof UnauthorizedError ? 'signed-out' : 'unreachable';
  });

  if (phase.value === 'connecting') {
    return (
      <Plate edge={plateClass('off')}>
        <Message>Connecting to the server…</Message>
      </Plate>
    );
  }
  if (phase.value === 'signed-out') {
    return (
      <Plate edge={plateClass('alert')}>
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
  if (phase.value === 'unreachable') {
    return (
      <Plate edge={plateClass('alert')}>
        <Message>Can't reach the server. Retrying…</Message>
      </Plate>
    );
  }
  return <LivePlayerCar snapshot={snapshot} />;
}

/** Renders once; the readouts, edge and tag follow the feed. */
function LivePlayerCar({ snapshot }: { snapshot: ReadonlySignal<DashboardSnapshot> }) {
  const dashboard = useComputed(() => snapshot.value.data);
  // The last snapshot stays on screen while the server is unreachable, marked so it is not read as current.
  const unreachable = useComputed(() => snapshot.value.status === 'error');
  const state = useComputed<TagState>(() => {
    const d = dashboard.value;
    return unreachable.value ? 'alert' : d?.session ? liveState(d) : 'off';
  });
  const edge = useComputed(() => plateClass(state.value));
  const tag = useComputed(() => {
    if (unreachable.value)
      return snapshot.value.error instanceof UnauthorizedError ? 'signed-out' : 'unreachable';
    return state.value === 'alert' ? 'stale' : null;
  });
  const age = useComputed(
    () => `${Math.round((dashboard.value?.telemetry.liveAgeMs ?? 0) / 1000)}s`,
  );
  const hasSession = useComputed(() => Boolean(dashboard.value?.session));
  const dim = useComputed(() => state.value === 'alert');

  return (
    <Plate edge={edge} tag={<Tag kind={tag} age={age} />}>
      {hasSession.value ? (
        <Readouts dashboard={dashboard} dim={dim} />
      ) : (
        <Message>No session. Waiting for a racing client to publish telemetry.</Message>
      )}
    </Plate>
  );
}

function Tag({
  kind,
  age,
}: {
  kind: ReadonlySignal<'signed-out' | 'unreachable' | 'stale' | null>;
  age: ReadonlySignal<string>;
}) {
  if (kind.value === 'signed-out') return <StatusTag state="alert">Signed out</StatusTag>;
  if (kind.value === 'unreachable') return <StatusTag state="alert">Server unreachable</StatusTag>;
  if (kind.value === 'stale') {
    return (
      <StatusTag state="alert">
        Stale · <span class="normal-case">{age}</span>
      </StatusTag>
    );
  }
  return null;
}

function Plate({
  edge,
  tag,
  children,
}: {
  edge: Edge;
  tag?: ComponentChildren;
  children: ComponentChildren;
}) {
  return (
    <section aria-labelledby="player-car-title" class={edge}>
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

function Readouts({
  dashboard,
  dim,
}: {
  dashboard: ReadonlySignal<DashboardDTO | null>;
  dim: ReadonlySignal<boolean>;
}) {
  const telemetry = useComputed(() => dashboard.value?.telemetry ?? null);
  const driver = useComputed(() => dashboard.value?.session?.driverName ?? UNKNOWN);
  const position = useComputed(() => show(telemetry.value?.position ?? null, (n) => `P${n}`));
  const lap = useComputed(() => show(telemetry.value?.lap ?? null));
  const fuel = useComputed(() => show(telemetry.value?.fuelLevel ?? null, (n) => n.toFixed(1)));
  const fuelLabel = useComputed(() => {
    const pct = telemetry.value?.fuelPct ?? null;
    return pct === null ? 'Fuel L' : `Fuel L · ${Math.round(pct * 100)}%`;
  });
  // Dimmed readouts: the counter reads its lime from the token, so it is set on the element.
  const listClass = useComputed(() =>
    cn(
      'flex flex-wrap gap-x-6 gap-y-4',
      dim.value && '[&_theme-counter]:[--color-brand-500:var(--color-text-muted)]',
    ),
  );

  return (
    <>
      <p class="mt-3 mb-4">
        <span class="text-text-muted">Driver · </span>
        {driver}
      </p>
      <dl class={listClass}>
        <Readout value={position} label="Position" />
        <Readout value={lap} label="Lap" />
        <Readout value={fuel} label={fuelLabel} />
      </dl>
    </>
  );
}

export function Readout({
  value,
  label,
}: {
  value: ReadonlySignal<string>;
  label: string | ReadonlySignal<string>;
}) {
  const text = typeof label === 'string' ? null : label;
  // A plain label never changes for a given readout; a signal label does.
  const counterLabel = useComputed(() => {
    const l = text ? text.value : (label as string);
    return `${l}: ${value.value === UNKNOWN ? 'unknown' : value.value}`;
  });
  return (
    <div class="flex flex-col items-start gap-1.5">
      <dt class="order-last text-xs font-semibold tracking-[0.1em] text-text-muted uppercase">
        {label}
      </dt>
      <dd class="m-0">
        <theme-counter value={value} label={counterLabel} />
      </dd>
    </div>
  );
}
