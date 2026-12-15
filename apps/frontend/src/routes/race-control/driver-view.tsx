import type { DashboardDTO, HeroState, RaceState, StrategySnapshot } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { LiveSnapshot } from '@/models/live-state.model';
import { cn } from '@/utilities/cn';
import { heroGaps, trend, TREND_CLASS, type HeroGap, type Side } from './battle.utils';
import {
  classNeighbours,
  deltaTone,
  formatDelta,
  formatElapsed,
  formatLapTime,
  formatPosition,
  gearLabel,
  kph,
  pitIn,
  stintProgress,
  UNKNOWN,
  type Neighbour,
  type Tone,
} from './driver-view.utils';

interface DriverViewProps {
  race: LiveSnapshot<RaceState>;
  dashboard: LiveSnapshot<DashboardDTO>;
}

/** Live, in-the-moment numbers for the driver, read at a glance: four large readouts, then the detail. */
export function DriverView({ race, dashboard }: DriverViewProps) {
  const hero = race.data?.hero ?? null;

  if (!hero) {
    return (
      <Plate title="Driver">
        <p class="mt-3 text-text-muted">
          {race.status === 'loading'
            ? 'Connecting to the server…'
            : 'No car to show. Waiting for a racing client to publish telemetry.'}
        </p>
      </Plate>
    );
  }

  const strategy = dashboard.data?.strategy ?? null;
  // Readouts dim when either feed is in error or the telemetry has gone stale; the sub-header tag says why.
  const dim = race.status === 'error' || dashboard.status === 'error' || Boolean(dashboard.data?.telemetry.stale);

  return (
    <div class="flex flex-col gap-4 md:gap-6">
      <HeroRow hero={hero} strategy={strategy} dim={dim} />
      <div class="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
        <Gaps race={race.data!} />
        <Inputs hero={hero} />
        <Stint hero={hero} strategy={strategy} />
      </div>
    </div>
  );
}

function HeroRow({ hero, strategy, dim }: { hero: HeroState; strategy: StrategySnapshot | null; dim: boolean }) {
  const fuel = strategy?.fuel.level ?? hero.fuelLevel;
  const perLap = strategy?.fuel.perLapAverage ?? null;
  const pit = pitIn(strategy);
  const lap = hero.lapCompleted >= 0 ? hero.lapCompleted + 1 : null;

  return (
    <div class="grid grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
      <Readout label="Position" value={formatPosition(hero.position)} dim={dim}>
        Class {formatPosition(hero.classPosition)}
      </Readout>
      <Readout label="Delta" value={formatDelta(hero.lapDeltaToBest)} tone={deltaTone(hero.lapDeltaToBest)} dim={dim}>
        Lap {lap ?? UNKNOWN}
      </Readout>
      <Readout label="Fuel" value={fuel === null ? UNKNOWN : fuel.toFixed(1)} dim={dim}>
        L{perLap === null ? '' : ` · ${perLap.toFixed(2)}/lap`}
      </Readout>
      <Readout label="Pit in" value={pit.value} tone={pit.tone ?? undefined} dim={dim}>
        {pit.unit}
      </Readout>
    </div>
  );
}

function Readout({
  label,
  value,
  tone,
  dim,
  children,
}: {
  label: string;
  value: string;
  tone?: Tone;
  dim: boolean;
  children: ComponentChildren;
}) {
  return (
    <section aria-label={label} class="ht-plate flex flex-col gap-2 px-4 py-4 md:px-5">
      <h2 class="ht-plate-title">{label}</h2>
      <p class="ht-readout m-0" data-tone={dim ? 'dim' : tone}>
        {value}
      </p>
      <p class="m-0 text-xs font-semibold tracking-widest text-text-muted uppercase">{children}</p>
    </section>
  );
}

function Gaps({ race }: { race: RaceState }) {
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

function GapRow({ side, neighbour, measured }: { side: Side; neighbour: Neighbour; measured: HeroGap | null }) {
  const { car, gap } = neighbour;
  // The gap model and the class order can disagree for a frame (mid-pass): no trend for a different car.
  const { text, tone } =
    measured?.car.carIdx === car.carIdx ? trend(side, measured.pair) : { text: 'Measuring…', tone: 'muted' as const };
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

function Inputs({ hero }: { hero: HeroState }) {
  const speed = kph(hero.speed);
  return (
    <Plate title="Inputs">
      <div class="mt-3 flex items-end gap-6">
        <div class="flex h-24 items-end gap-2">
          <Bar label="Throttle" value={hero.throttle} class="bg-brand-500" />
          <Bar label="Brake" value={hero.brake} class="bg-danger-500" />
        </div>
        <div>
          <p class="m-0 text-5xl leading-none font-bold">{gearLabel(hero.gear)}</p>
          <p class="m-0 mt-1 text-xs font-semibold tracking-widest text-text-muted uppercase">Gear</p>
        </div>
        <div>
          <p class="m-0 text-3xl leading-none font-bold tabular-nums">{speed ?? UNKNOWN}</p>
          <p class="m-0 mt-1 text-xs font-semibold tracking-widest text-text-muted uppercase">km/h</p>
        </div>
      </div>
    </Plate>
  );
}

function Bar({ label, value, class: fill }: { label: string; value: number | null; class: string }) {
  const pct = value === null ? 0 : Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : pct}
      class="relative h-full w-5 overflow-hidden rounded-theme-sm bg-surface-alt"
    >
      <span class={cn('absolute inset-x-0 bottom-0', fill)} style={{ height: `${pct}%` }} />
    </div>
  );
}

function Stint({ hero, strategy }: { hero: HeroState; strategy: StrategySnapshot | null }) {
  const progress = stintProgress(hero, strategy);
  const inCar = useElapsedSince(hero.stintStartedAt);
  return (
    <Plate title={hero.stintNo === null ? 'Stint' : `Stint ${hero.stintNo}`}>
      <p class="mt-3 mb-0 text-3xl leading-none font-bold tabular-nums">{formatElapsed(inCar)}</p>
      <p class="m-0 mt-1 text-xs font-semibold tracking-widest text-text-muted uppercase">In the car</p>
      <div
        role="meter"
        aria-label="Stint progress"
        aria-valuemin={0}
        aria-valuemax={progress.total ?? undefined}
        aria-valuenow={progress.done ?? undefined}
        class="mt-4 h-3 overflow-hidden rounded-theme-sm bg-surface-alt"
      >
        <span class="block h-full bg-brand-500" style={{ width: `${Math.round((progress.fraction ?? 0) * 100)}%` }} />
      </div>
      <p class="m-0 mt-2 text-sm text-text-muted">
        Lap {progress.done ?? UNKNOWN} of {progress.total === null ? UNKNOWN : `~${progress.total}`} · Last{' '}
        {formatLapTime(hero.lastLapTime)} · Best {formatLapTime(hero.bestLapTime)}
      </p>
    </Plate>
  );
}

/** Milliseconds since `start`, ticking each second; null without a start. */
function useElapsedSince(start: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (start === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  return start === null ? null : Math.max(0, now - start);
}

function Plate({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section aria-label={title} class="ht-plate">
      <h2 class="ht-plate-title">{title}</h2>
      {children}
    </section>
  );
}
