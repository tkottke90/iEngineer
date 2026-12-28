import type { DashboardDTO, HeroState, RaceState, StrategySnapshot } from '@iracing-engineer/types';
import { useComputed, useSignal, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';
import type { LiveSnapshot } from '@/models/live-state.model';
import { cn } from '@/utilities/cn';
import { heroGaps, trend, TREND_CLASS, type HeroGap, type Side } from './battle.utils';
import { NotBoundError } from '@/services/api';
import {
  classNeighbours,
  deltaTone,
  formatDelta,
  formatElapsed,
  formatLapTime,
  fuelLevelLine,
  formatPosition,
  gearLabel,
  hasTelemetry,
  kph,
  lastLapPart,
  NO_TELEMETRY,
  pitIn,
  stintProgress,
  tankFraction,
  UNKNOWN,
  type Neighbour,
  type Tone,
} from './driver-view.utils';

interface DriverViewProps {
  race: ReadonlySignal<LiveSnapshot<RaceState>>;
  dashboard: ReadonlySignal<LiveSnapshot<DashboardDTO>>;
}

type Hero = ReadonlySignal<HeroState | null>;
type Strategy = ReadonlySignal<StrategySnapshot | null>;

/** Live, in-the-moment numbers for the driver, read at a glance: four large readouts, then the detail. */
export function DriverView({ race, dashboard }: DriverViewProps) {
  const state = useComputed(() =>
    // First: a failed feed keeps its last data, which a user no longer bound may not see.
    race.value.error instanceof NotBoundError
      ? 'not-bound'
      : race.value.data?.hero
        ? 'ready'
        : race.value.status === 'loading'
          ? 'connecting'
          : 'no-car',
  );

  if (state.value === 'ready') return <DriverPanels race={race} dashboard={dashboard} />;
  return (
    <Plate title="Driver">
      <p class="mt-3 text-text-muted">
        {state.value === 'not-bound'
          ? 'No live session for you. Sign in on the desktop app, or link your iRacing account, to see your sessions.'
          : state.value === 'connecting'
            ? 'Connecting to the server…'
            : 'No car to show. Waiting for a racing client to publish telemetry.'}
      </p>
    </Plate>
  );
}

/** Renders once per car: each number below is bound to its own derived signal. */
function DriverPanels({ race, dashboard }: DriverViewProps) {
  const hero = useComputed(() => race.value.data?.hero ?? null);
  const strategy = useComputed(() => dashboard.value.data?.strategy ?? null);
  // Readouts dim when either feed is in error or the telemetry has gone stale; the sub-header tag says why.
  const dim = useComputed(
    () =>
      race.value.status === 'error' ||
      dashboard.value.status === 'error' ||
      Boolean(dashboard.value.data?.telemetry.stale),
  );

  // Another car than the player's has field data only (Docs/Specs/live-views.md §2).
  const telemetry = useComputed(() => !hero.value || hasTelemetry(hero.value));

  // The server estimates our fuel when the driver sends no car data: that is shown, not "no telemetry".
  const fuelKnown = useComputed(
    () => telemetry.value || strategy.value?.fuel.source === 'estimated',
  );

  return (
    <div class="flex flex-col gap-4 md:gap-6">
      <HeroRow hero={hero} strategy={strategy} dim={dim} telemetry={fuelKnown} />
      <div class="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
        <Gaps race={race} />
        <Inputs hero={hero} telemetry={telemetry} />
        <Stint hero={hero} strategy={strategy} telemetry={fuelKnown} />
      </div>
    </div>
  );
}

/** A derived value of our car, or `fallback` in the moment the car is gone and the view has not yet switched. */
function useHero<T>(hero: Hero, read: (h: HeroState) => T, fallback: T): ReadonlySignal<T> {
  return useComputed(() => {
    const h = hero.value;
    return h ? read(h) : fallback;
  });
}

export function HeroRow({
  hero,
  strategy,
  dim,
  telemetry,
}: {
  hero: Hero;
  strategy: Strategy;
  dim: ReadonlySignal<boolean>;
  /** False for a car with neither car data nor an estimate: fuel says so. Defaults to true. */
  telemetry?: ReadonlySignal<boolean>;
}) {
  const position = useHero(hero, (h) => formatPosition(h.position), UNKNOWN);
  const classPosition = useHero(hero, (h) => `Class ${formatPosition(h.classPosition)}`, '');
  const delta = useHero(hero, (h) => formatDelta(h.lapDeltaToBest), UNKNOWN);
  const toneOfDelta = useHero(hero, (h) => deltaTone(h.lapDeltaToBest), undefined);
  const lap = useHero(hero, (h) => `Lap ${h.lapCompleted >= 0 ? h.lapCompleted + 1 : UNKNOWN}`, '');
  const fuel = useComputed(() => {
    const level = strategy.value?.fuel.level ?? hero.value?.fuelLevel ?? null;
    return level === null ? UNKNOWN : level.toFixed(1);
  });
  // An estimate (no in-car fuel) is labelled (Docs/Specs/pit-plan-fuel-estimate.md).
  const estimated = useComputed(() => strategy.value?.fuel.source === 'estimated');
  const perLap = useComputed(() => {
    if (telemetry && !telemetry.value) return NO_TELEMETRY;
    const avg = strategy.value?.fuel.perLapAverage ?? null;
    const last = strategy.value ? lastLapPart(strategy.value.fuel) : null;
    return `L${estimated.value ? ' est.' : ''}${avg === null ? '' : ` · ${avg.toFixed(2)}/lap`}${last === null ? '' : ` · ${last}`}`;
  });
  // How full the tank is (Docs/Specs/race-control-fuel-detail.md §1); no gauge without a level or a capacity.
  const fuelFraction = useComputed(() =>
    strategy.value ? tankFraction(strategy.value.fuel) : null,
  );
  const fuelMeterLabel = useComputed(
    () => `Fuel ${(strategy.value && fuelLevelLine(strategy.value.fuel)) ?? UNKNOWN}`,
  );
  const fuelMeter = useMemo(
    () => ({ fraction: fuelFraction, label: fuelMeterLabel }),
    [fuelFraction, fuelMeterLabel],
  );
  const pitValue = useComputed(() => pitIn(strategy.value).value);
  const pitTone = useComputed(() => pitIn(strategy.value).tone ?? undefined);
  const pitUnit = useComputed(
    () => `${pitIn(strategy.value).unit}${estimated.value ? ' · est.' : ''}`,
  );

  return (
    <div class="grid grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
      <Readout label="Position" value={position} dim={dim} sub={classPosition} />
      <Readout label="Delta" value={delta} tone={toneOfDelta} dim={dim} sub={lap} />
      <Readout label="Fuel" value={fuel} dim={dim} sub={perLap} meter={fuelMeter} />
      <Readout label="Pit in" value={pitValue} tone={pitTone} dim={dim} sub={pitUnit} />
    </div>
  );
}

export interface ReadoutMeter {
  /** 0–1, or null for no meter. */
  fraction: ReadonlySignal<number | null>;
  label: ReadonlySignal<string>;
}

export function Readout({
  label,
  value,
  tone,
  dim,
  sub,
  meter,
}: {
  label: string;
  value: ReadonlySignal<string>;
  tone?: ReadonlySignal<Tone | undefined>;
  dim: ReadonlySignal<boolean>;
  sub: ReadonlySignal<string>;
  /** A thin bar under the value, such as how full the tank is. */
  meter?: ReadoutMeter;
}) {
  const dataTone = useComputed(() => (dim.value ? 'dim' : tone?.value));
  const hasMeter = useComputed(() => (meter?.fraction.value ?? null) !== null);
  const percent = useComputed(() => Math.round((meter?.fraction.value ?? 0) * 100));
  const width = useComputed(() => `width: ${percent.value}%`);
  return (
    <section aria-label={label} class="ht-plate flex flex-col gap-2 px-4 py-4 md:px-5">
      <h2 class="ht-plate-title">{label}</h2>
      <p class="ht-readout m-0" data-tone={dataTone}>
        {value}
      </p>
      {hasMeter.value && meter && (
        <div
          role="meter"
          aria-label={meter.label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          class="h-2 overflow-hidden rounded-theme-sm bg-surface-alt"
        >
          <span class="block h-full bg-brand-500" style={width} />
        </div>
      )}
      <p class="m-0 text-xs font-semibold tracking-widest text-text-muted uppercase">{sub}</p>
    </section>
  );
}

/** A list: re-renders with each race push, on its own. */
export function Gaps({ race: snapshot }: { race: ReadonlySignal<LiveSnapshot<RaceState>> }) {
  const race = snapshot.value.data;
  if (!race) return null;
  const { ahead, behind } = classNeighbours(race);
  const measured = heroGaps(race);
  return (
    <Plate title="Gaps">
      {!ahead && !behind ? (
        <p class="mt-3 text-text-muted">No cars in class around you.</p>
      ) : (
        <dl class="mt-3 flex flex-col gap-2">
          {ahead && <GapRow side="ahead" neighbour={ahead} measured={measured.ahead} />}
          {behind && <GapRow side="behind" neighbour={behind} measured={measured.behind} />}
        </dl>
      )}
    </Plate>
  );
}

function GapRow({
  side,
  neighbour,
  measured,
}: {
  side: Side;
  neighbour: Neighbour;
  measured: HeroGap | null;
}) {
  const { car, gap } = neighbour;
  // The gap model and the class order can disagree for a frame (mid-pass): no trend for a different car.
  const { text, tone } =
    measured?.car.carIdx === car.carIdx
      ? trend(side, measured.pair)
      : { text: 'Measuring…', tone: 'muted' as const };
  return (
    <div class="flex flex-wrap items-baseline gap-x-3 text-lg font-semibold">
      <dt class="flex min-w-0 flex-1 items-baseline gap-2">
        <span aria-label={side === 'ahead' ? 'Ahead' : 'Behind'} class="text-text-muted">
          {side === 'ahead' ? '▲' : '▼'}
        </span>
        <span>#{car.carNumber}</span>
        <span class="truncate text-sm font-normal text-text-muted">{car.driverName}</span>
      </dt>
      <dd class="m-0 tabular-nums">{gap === 'lapped' ? 'lapped' : gap.toFixed(1)}</dd>
      <dd data-tone={tone} class={cn('m-0 basis-full text-sm font-normal', TREND_CLASS[tone])}>
        {text}
      </dd>
    </div>
  );
}

function Inputs({ hero, telemetry }: { hero: Hero; telemetry: ReadonlySignal<boolean> }) {
  const gear = useHero(hero, (h) => gearLabel(h.gear), UNKNOWN);
  const speed = useHero(hero, (h) => String(kph(h.speed) ?? UNKNOWN), UNKNOWN);
  const throttle = useHero(hero, (h) => h.throttle, null);
  const brake = useHero(hero, (h) => h.brake, null);
  if (!telemetry.value) {
    return (
      <Plate title="Inputs">
        <NoTelemetry />
      </Plate>
    );
  }
  return (
    <Plate title="Inputs">
      <div class="mt-3 flex items-end gap-6">
        <div class="flex h-24 items-end gap-2">
          <Bar label="Throttle" value={throttle} class="bg-brand-500" />
          <Bar label="Brake" value={brake} class="bg-danger-500" />
        </div>
        <div>
          <p class="m-0 text-5xl leading-none font-bold">{gear}</p>
          <p class="m-0 mt-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
            Gear
          </p>
        </div>
        <div>
          <p class="m-0 text-3xl leading-none font-bold tabular-nums">{speed}</p>
          <p class="m-0 mt-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
            km/h
          </p>
        </div>
      </div>
    </Plate>
  );
}

function Bar({
  label,
  value,
  class: fill,
}: {
  label: string;
  value: ReadonlySignal<number | null>;
  class: string;
}) {
  const pct = useComputed(() =>
    value.value === null ? 0 : Math.round(Math.min(1, Math.max(0, value.value)) * 100),
  );
  const now = useComputed(() => (value.value === null ? undefined : pct.value));
  const height = useComputed(() => `height: ${pct.value}%`);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={now}
      class="relative h-full w-5 overflow-hidden rounded-theme-sm bg-surface-alt"
    >
      <span class={cn('absolute inset-x-0 bottom-0', fill)} style={height} />
    </div>
  );
}

function Stint({
  hero,
  strategy,
  telemetry,
}: {
  hero: Hero;
  strategy: Strategy;
  telemetry: ReadonlySignal<boolean>;
}) {
  const progress = useComputed(() =>
    hero.value ? stintProgress(hero.value, strategy.value) : null,
  );
  const title = useHero(
    hero,
    (h) => (h.stintNo === null ? 'Stint' : `Stint ${h.stintNo}`),
    'Stint',
  );
  const inCar = useElapsedSince(useHero(hero, (h) => h.stintStartedAt, null));
  const total = useComputed(() => progress.value?.total ?? undefined);
  // Past the planned stop the bar stays full.
  const done = useComputed(() => {
    const p = progress.value;
    return p?.done == null ? undefined : Math.min(p.done, p.total ?? p.done);
  });
  const width = useComputed(() => `width: ${Math.round((progress.value?.fraction ?? 0) * 100)}%`);
  const summary = useComputed(() => {
    const p = progress.value;
    const h = hero.value;
    return (
      `Lap ${p?.done ?? UNKNOWN} of ${p?.total == null ? UNKNOWN : `~${p.total}`} · ` +
      `Last ${formatLapTime(h?.lastLapTime ?? null)} · Best ${formatLapTime(h?.bestLapTime ?? null)}`
    );
  });
  return (
    <Plate title={title}>
      <p class="mt-3 mb-0 text-3xl leading-none font-bold tabular-nums">{inCar}</p>
      <p class="m-0 mt-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
        In the car
      </p>
      {telemetry.value ? (
        <div
          role="meter"
          aria-label="Stint progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          class="mt-4 h-3 overflow-hidden rounded-theme-sm bg-surface-alt"
        >
          <span class="block h-full bg-brand-500" style={width} />
        </div>
      ) : (
        <NoTelemetry />
      )}
      <p class="m-0 mt-2 text-sm text-text-muted">{summary}</p>
    </Plate>
  );
}

/** Time since `start`, as text, ticking each second; a dash without a start. */
function useElapsedSince(start: ReadonlySignal<number | null>): ReadonlySignal<string> {
  const now = useSignal(Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      now.value = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  }, [now]);
  return useComputed(() =>
    formatElapsed(start.value === null ? null : Math.max(0, now.value - start.value)),
  );
}

function NoTelemetry() {
  return <p class="mt-3 mb-0 text-sm text-text-muted">{NO_TELEMETRY}</p>;
}

function Plate({
  title,
  children,
}: {
  title: string | ReadonlySignal<string>;
  children: ComponentChildren;
}) {
  return (
    <section aria-label={title} class="ht-plate">
      <h2 class="ht-plate-title">{title}</h2>
      {children}
    </section>
  );
}
