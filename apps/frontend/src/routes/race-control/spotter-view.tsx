import type { CarState, DashboardDTO, RaceState } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { LiveSnapshot } from '@/models/live-state.model';
import { useRaceEvents } from '@/services/race-control.service';
import { cn } from '@/utilities/cn';
import { heroGaps, trend, TREND_CLASS, type HeroGap, type Side } from './battle.utils';
import { formatLapTime, UNKNOWN } from './driver-view.utils';
import { PitPlan } from './pit-plan';
import { SessionBar } from './session-bar';
import {
  aroundUs,
  CHIPS,
  DEFAULT_CHIPS,
  describeEvent,
  formatEventTime,
  visibleEvents,
  type EventChip,
  type EventTone,
  hasMultipleClasses,
  isTrouble,
  lapTag,
  STATUS_LABEL,
  standings,
  stripDots,
  troubleCars,
  type AroundRow,
  type DotKind,
  type StandingRow,
  type StandingsScope,
} from './spotter-view.utils';

interface SpotterViewProps {
  race: LiveSnapshot<RaceState>;
  dashboard: LiveSnapshot<DashboardDTO>;
}

/** Race-level information for whoever is spotting: where every car is, who is around us, the order, and trouble. */
export function SpotterView({ race, dashboard }: SpotterViewProps) {
  const [scope, setScope] = useState<StandingsScope>('class');
  const data = race.data;

  if (!data) {
    return (
      <Plate title="Spotter">
        <Message>{race.status === 'loading' ? 'Connecting to the server…' : "Can't reach the server. Retrying…"}</Message>
      </Plate>
    );
  }
  if (!data.session) {
    return (
      <Plate title="Spotter">
        <Message>No session</Message>
      </Plate>
    );
  }

  // The lists dim when either feed is in error or the telemetry has gone stale; the sub-header tag says why.
  const dim = race.status === 'error' || dashboard.status === 'error' || Boolean(dashboard.data?.telemetry.stale);
  const multiClass = data.hero !== null && hasMultipleClasses(data);

  return (
    <div
      class={cn(
        'flex flex-col gap-4 md:gap-6',
        // From lg: the session bar spans the top; under it the Pit plan is a full-height third column and the rest
        // fill columns 1–2 in order.
        'lg:grid lg:grid-cols-[1fr_1.3fr_minmax(18rem,0.95fr)] lg:grid-rows-[auto_auto_auto_auto_1fr]',
        dim && 'opacity-60',
      )}
      data-dim={dim || undefined}
    >
      <SessionBar
        session={data.session}
        hasHero={data.hero !== null}
        strategy={dashboard.data?.strategy ?? null}
        class="lg:col-span-3"
      />
      {/* self-start: the track keeps its own height however tall the Pit plan beside it is. */}
      <div class="flex flex-col gap-4 lg:col-span-2 lg:self-start">
        <TrackStrip race={data} />
        <TroubleLine cars={troubleCars(data)} />
      </div>
      <AheadBehind race={data} class="lg:col-span-2" />
      <PitPlan
        race={data}
        strategy={dashboard.data?.strategy ?? null}
        class="lg:col-start-3 lg:row-span-4 lg:row-start-2"
      />
      <div class="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1.3fr] md:gap-6 lg:contents">
        <AroundUs rows={aroundUs(data)} hero={data.hero} />
        <Standings
          rows={standings(data, multiClass ? scope : 'all')}
          scope={multiClass ? scope : null}
          onScope={setScope}
        />
      </div>
      <EventFeed race={data} scope={multiClass ? scope : 'all'} class="lg:col-span-2" />
    </div>
  );
}

const DOT_CLASS: Record<DotKind, string> = {
  us: 'z-10 size-3.5 bg-brand-500',
  trouble: 'z-[5] size-2.5 bg-danger-500',
  pit: 'size-2.5 bg-warning-500',
  class: 'size-2.5 bg-chip-ring',
  other: 'size-2.5 bg-chip-ring-blue',
};

function TrackStrip({ race }: { race: RaceState }) {
  const dots = stripDots(race);
  const trouble = dots.filter((d) => d.kind === 'trouble').length;
  const summary = `${dots.length} cars on track${trouble ? `, ${trouble} in trouble` : ''}`;

  return (
    <Plate title="Track" class="py-3">
      <div role="img" aria-label={summary} class="relative mt-2 h-6 rounded-theme-sm bg-surface-alt">
        <span aria-hidden="true" class="absolute inset-y-0 left-0 w-0.5 bg-text" />
        {dots.map((dot) => (
          <span
            key={dot.carIdx}
            data-kind={dot.kind}
            class={cn(
              'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-void',
              DOT_CLASS[dot.kind],
            )}
            style={{ left: `${dot.x * 100}%` }}
          />
        ))}
      </div>
    </Plate>
  );
}

function TroubleLine({ cars }: { cars: CarState[] }) {
  if (cars.length === 0) return null;
  return (
    <section aria-label="Trouble" class="flex flex-wrap gap-x-6 gap-y-2">
      {cars.map((car) => (
        <span key={car.carIdx} class="ht-tag" data-state="alert">
          #{car.carNumber} {car.driverName} · {STATUS_LABEL[car.status]}
        </span>
      ))}
    </section>
  );
}

/** The cars directly ahead and behind in our class: gap, and whether it is shrinking or growing. */
function AheadBehind({ race, class: className }: { race: RaceState; class?: string }) {
  // Unclassified (before the start, or not yet scored), "leading" and "last" would both be wrong.
  if (!race.hero || race.hero.classPosition <= 0) return null;
  const { ahead, behind } = heroGaps(race);
  return (
    <section aria-label="Ahead / Behind" class={cn('ht-plate grid gap-4 md:grid-cols-2 md:gap-6', className)}>
      <BattleSide side="ahead" gap={ahead} />
      <BattleSide side="behind" gap={behind} />
    </section>
  );
}

function BattleSide({ side, gap }: { side: Side; gap: HeroGap | null }) {
  const title = side === 'ahead' ? 'Ahead' : 'Behind';
  if (!gap) {
    return (
      <div>
        <h2 class="ht-plate-title">{title}</h2>
        <p class="mt-2 mb-0 text-sm text-text-muted">{side === 'ahead' ? 'Leading the class' : 'Last in class'}</p>
      </div>
    );
  }
  const { text, tone } = trend(side, gap.pair);
  const seconds = gap.pair.gapSeconds.toFixed(1);
  return (
    <div data-side={side} class="min-w-0">
      <h2 class="ht-plate-title">{title}</h2>
      <p class="mt-2 mb-0 flex items-baseline gap-2">
        <span aria-hidden="true" class="text-text-muted">
          {side === 'ahead' ? '▲' : '▼'}
        </span>
        <span class="font-semibold">#{gap.car.carNumber}</span>
        <span class="min-w-0 flex-1 truncate text-text-muted">{gap.car.driverName}</span>
        <span class="font-semibold tabular-nums">{side === 'ahead' ? `+${seconds}s` : `−${seconds}s`}</span>
      </p>
      <p data-tone={tone} class={cn('mt-1 mb-0 text-sm', TREND_CLASS[tone])}>
        {text}
      </p>
    </div>
  );
}

function StatusCell({ car }: { car: CarState }) {
  const label = STATUS_LABEL[car.status];
  if (!label) return null;
  return (
    <span
      class={cn(
        'text-xs font-bold tracking-widest whitespace-nowrap',
        isTrouble(car.status) ? 'text-danger-500' : car.status === 'pit' ? 'text-warning-500' : 'text-text-muted',
      )}
    >
      {label}
    </span>
  );
}

function AroundUs({ rows, hero }: { rows: AroundRow[]; hero: RaceState['hero'] }) {
  return (
    <Plate title="Around us">
      {rows.length === 0 ? (
        <Message>No car to follow.</Message>
      ) : (
        <table class="mt-3 w-full border-collapse text-sm">
          <tbody>
            {rows.map((row) => {
              const otherClass = hero !== null && row.car.carClassId !== hero.carClassId;
              return (
                <tr key={row.car.carIdx} data-us={row.isUs || undefined} class={cn(row.isUs && 'bg-brand-900 text-brand-400')}>
                  <td class={cn('px-2 py-1 font-semibold', otherClass && 'text-chip-ring-blue')}>
                    <span aria-label={otherClass ? 'Other class, overall position' : 'Class position'}>
                      P{otherClass ? row.car.position || UNKNOWN : row.car.classPosition || UNKNOWN}
                    </span>
                  </td>
                  <td class="w-full truncate px-2 py-1">
                    <span class="font-semibold">#{row.car.carNumber}</span>{' '}
                    <span class={cn(!row.isUs && 'text-text-muted')}>{row.isUs ? 'Us' : row.car.driverName}</span>
                  </td>
                  <td class="px-2 py-1 text-right tabular-nums">{row.isUs ? '' : formatSigned(row.gapS)}</td>
                  <td class="px-2 py-1 text-right text-xs font-bold">{lapTag(row.laps)}</td>
                  <td class="px-2 py-1 text-right">
                    <StatusCell car={row.car} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Plate>
  );
}

function formatSigned(seconds: number | null): string {
  if (seconds === null) return UNKNOWN;
  return `${seconds >= 0 ? '+' : '−'}${Math.abs(seconds).toFixed(1)}`;
}

function Standings({
  rows,
  scope,
  onScope,
}: {
  rows: StandingRow[];
  /** null: one class (or no player car), so no toggle. */
  scope: StandingsScope | null;
  onScope: (scope: StandingsScope) => void;
}) {
  return (
    <Plate
      title="Standings"
      action={
        scope && (
          <div role="group" aria-label="Standings scope" class="flex gap-2">
            {(['class', 'all'] as const).map((s) => (
              <button
                key={s}
                type="button"
                class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
                aria-pressed={scope === s}
                onClick={() => onScope(s)}
              >
                {s === 'class' ? 'Class' : 'All'}
              </button>
            ))}
          </div>
        )
      }
    >
      <table class="mt-3 w-full border-collapse text-sm">
        <thead>
          <tr class="text-left text-xs tracking-widest text-text-muted uppercase">
            <th class="px-2 py-1 font-semibold">Pos</th>
            <th class="px-2 py-1 font-semibold">Car</th>
            <th class="px-2 py-1 text-right font-semibold">Gap</th>
            <th class="hidden px-2 py-1 text-right font-semibold xl:table-cell">Int</th>
            <th class="hidden px-2 py-1 text-right font-semibold xl:table-cell">Last</th>
            <th class="hidden px-2 py-1 text-right font-semibold xl:table-cell">Best</th>
            <th class="hidden px-2 py-1 text-right font-semibold xl:table-cell">Pits</th>
            <th class="px-2 py-1 text-right font-semibold">
              <span class="sr-only">Status</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.car.carIdx}
              data-us={row.isUs || undefined}
              data-trouble={isTrouble(row.car.status) || undefined}
              class={cn(
                row.isUs && 'bg-brand-900 text-brand-400',
                isTrouble(row.car.status) && 'shadow-[inset_3px_0_0_var(--color-danger-500)]',
              )}
            >
              <td class="px-2 py-1 font-semibold">{row.position > 0 ? `P${row.position}` : UNKNOWN}</td>
              <td class="w-full max-w-0 truncate px-2 py-1">
                <span class="font-semibold">#{row.car.carNumber}</span>{' '}
                <span class={cn(!row.isUs && 'text-text-muted')}>{row.car.driverName}</span>
              </td>
              <td class="px-2 py-1 text-right tabular-nums">{row.gap}</td>
              <td class="hidden px-2 py-1 text-right tabular-nums xl:table-cell">{row.interval}</td>
              <td class="hidden px-2 py-1 text-right tabular-nums xl:table-cell">{formatLapTime(row.car.lastLapTime)}</td>
              <td class={cn('hidden px-2 py-1 text-right tabular-nums xl:table-cell', row.fastest && 'text-brand-500')}>
                {formatLapTime(row.car.bestLapTime)}
              </td>
              <td class="hidden px-2 py-1 text-right tabular-nums xl:table-cell">{row.car.pitStops}</td>
              <td class="px-2 py-1 text-right">
                <StatusCell car={row.car} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Plate>
  );
}

function Plate({
  title,
  action,
  class: className,
  children,
}: {
  title: string;
  action?: ComponentChildren;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <section aria-label={title} class={cn('ht-plate', className)}>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="ht-plate-title">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Message({ children }: { children: ComponentChildren }) {
  return <p class="mt-3 text-text-muted">{children}</p>;
}

const FILTERS_KEY = 'iengineer.race-control.event-filters';
const CHIP_IDS = new Set<string>(CHIPS.map((c) => c.id));

// Per browser, like Auto: storage can be unavailable (private windows), and the defaults apply then.
function readChips(): Set<EventChip> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? 'null');
    if (Array.isArray(stored)) return new Set(stored.filter((id): id is EventChip => CHIP_IDS.has(id)));
  } catch {
    // Fall through to the defaults.
  }
  return new Set(DEFAULT_CHIPS);
}

function writeChips(chips: Set<EventChip>): void {
  try {
    localStorage.setItem(FILTERS_KEY, JSON.stringify([...chips]));
  } catch {
    // Not remembered; the chips still work for this page.
  }
}

const TONE_CLASS: Record<EventTone, string> = {
  trouble: 'text-danger-500',
  pit: 'text-warning-500',
  us: 'text-brand-500',
  neutral: 'text-text',
};

/** What happened, newest first: the session's recent race events, filtered by chips and the standings' scope. */
function EventFeed({ race, scope, class: className }: { race: RaceState; scope: StandingsScope; class?: string }) {
  const events = useRaceEvents();
  const log = events.log.value;
  const connected = events.connected.value;
  const [chips, setChips] = useState(readChips);

  const toggle = (id: EventChip) => {
    const next = new Set(chips);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChips(next);
    writeChips(next);
  };

  const shown = visibleEvents(log.events, { chips, scope, race });

  return (
    <Plate
      title="Events"
      class={className}
      action={
        <div role="group" aria-label="Event filters" class="flex flex-wrap gap-1.5">
          {CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              class="ht-navkey cursor-pointer px-2 py-0.5 text-[0.6875rem]"
              aria-pressed={chips.has(chip.id)}
              onClick={() => toggle(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      }
    >
      {!connected && <p class="mt-3 mb-0 text-sm text-text-muted">Live events need the connection to the server.</p>}
      {shown.length === 0 ? (
        <Message>No events yet</Message>
      ) : (
        <ol aria-label="Race events, newest first" class="mt-3 max-h-64 overflow-y-auto">
          {shown.map((event, i) => {
            const { text, tone } = describeEvent(event, race);
            return (
              <li
                key={`${event.sessionTime}-${event.type}-${i}`}
                class="flex gap-4 border-b border-border-lo py-1 text-sm"
              >
                <span class="w-28 shrink-0 text-text-muted tabular-nums">{formatEventTime(event)}</span>
                <span class={TONE_CLASS[tone]}>{text}</span>
              </li>
            );
          })}
        </ol>
      )}
    </Plate>
  );
}
