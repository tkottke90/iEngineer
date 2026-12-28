import type { DashboardDTO, LiveScope, RaceState } from '@iracing-engineer/types';
import { signal, useComputed, useSignal, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import type { LiveSnapshot } from '@/models/live-state.model';
import { useRaceEvents } from '@/services/race-control.service';
import { cn } from '@/utilities/cn';
import {
  heroGaps,
  trend,
  TREND_CLASS,
  type HeroGap,
  type Side,
  gapLabel,
  pace,
} from './battle.utils';
import { UNKNOWN } from './driver-view.utils';
import { PitPlan } from './pit-plan';
import { SessionBar } from './session-bar';
import { NotBoundError } from '@/services/api';
import type { SocketStatus } from '@/services/socket';
import {
  aroundUs,
  aroundView,
  CHIPS,
  DEFAULT_CHIPS,
  describeEvent,
  formatEventTime,
  hasMultipleClasses,
  rowScrollTop,
  standings,
  standingView,
  stripDots,
  visibleEvents,
  type AroundView,
  type DotKind,
  type EventChip,
  type EventTone,
  type StandingsScope,
  type StandingView,
  STATUS_TONE_CLASS,
  type StatusTone,
} from './spotter-view.utils';

/** From lg a list plate is a column: its title row on top, the list filling the rest and scrolling inside it. */
const LIST_PLATE = 'lg:flex lg:min-h-0 lg:flex-col lg:py-3';
const LIST_SCROLL = 'lg:min-h-0 lg:flex-1 lg:overflow-y-auto';

interface SpotterViewProps {
  race: ReadonlySignal<LiveSnapshot<RaceState>>;
  dashboard: ReadonlySignal<LiveSnapshot<DashboardDTO>>;
  /** The followed session and car, and the socket's state: the Pit plan's Laps tab fetches by them. */
  scope: ReadonlySignal<LiveScope | null>;
  connection: ReadonlySignal<SocketStatus>;
}

/** The race as of the last push; null in the moment it is gone and the view has not yet switched. */
type Race = ReadonlySignal<RaceState | null>;

/** Race-level information for whoever is spotting: where every car is, who is around us, the order, and trouble. */
export function SpotterView({ race, dashboard, scope, connection }: SpotterViewProps) {
  const state = useComputed(() => {
    const { data, status, error } = race.value;
    // First: a failed feed keeps its last data, which a user no longer bound may not see.
    if (error instanceof NotBoundError) return 'not-bound';
    if (!data) return status === 'loading' ? 'connecting' : 'unreachable';
    return data.session ? 'ready' : 'no-session';
  });

  if (state.value === 'ready')
    return (
      <SpotterPanels race={race} dashboard={dashboard} scope={scope} connection={connection} />
    );
  return (
    <Plate title="Spotter">
      <Message>
        {state.value === 'not-bound'
          ? 'No live session for you. Sign in on the desktop app, or link your iRacing account, to see your sessions.'
          : state.value === 'connecting'
            ? 'Connecting to the server…'
            : state.value === 'unreachable'
              ? "Can't reach the server. Retrying…"
              : 'No session'}
      </Message>
    </Plate>
  );
}

/** Renders once per session: each plate below reads the race itself. */
function SpotterPanels({
  race: snapshot,
  dashboard,
  scope: liveScope,
  connection,
}: SpotterViewProps) {
  const scope = useSignal<StandingsScope>('class');
  const chooseScope = useCallback(
    (next: StandingsScope) => {
      scope.value = next;
    },
    [scope],
  );
  const race = useComputed(() => snapshot.value.data);
  const strategy = useComputed(() => dashboard.value.data?.strategy ?? null);
  const session = useComputed(() => race.value?.session ?? null);
  const hasHero = useComputed(() => Boolean(race.value?.hero));
  const multiClass = useComputed(
    () => Boolean(race.value?.hero) && hasMultipleClasses(race.value!),
  );
  /** null: one class (or no player car), so no toggle. */
  const shownScope = useComputed(() => (multiClass.value ? scope.value : null));
  const eventScope = useComputed(() => shownScope.value ?? 'all');
  // The lists dim when either feed is in error or the telemetry has gone stale; the sub-header tag says why.
  const dim = useComputed(
    () =>
      snapshot.value.status === 'error' ||
      dashboard.value.status === 'error' ||
      Boolean(dashboard.value.data?.telemetry.stale),
  );
  const gridClass = useComputed(() =>
    cn(
      'flex flex-col gap-4 md:gap-6',
      // From lg the view fills the window (Docs/Specs/race-control-spotter-fit.md): the session bar spans the top, the
      // Pit plan is a full-height third column, and the lists share what is left (Around us and Standings two parts,
      // Events one), each at least 8rem. Every plate has an explicit row, so a hidden one (Ahead / Behind) leaves its
      // row empty rather than shifting the rest. Gaps and plate padding are tighter there, to leave the lists room.
      'lg:grid lg:h-full lg:gap-4 lg:grid-cols-[1fr_1.3fr_minmax(18rem,0.95fr)]',
      'lg:grid-rows-[auto_auto_auto_minmax(8rem,2fr)_minmax(8rem,1fr)]',
      dim.value && 'opacity-60',
    ),
  );
  const dataDim = useComputed(() => dim.value || undefined);

  return (
    <div class={gridClass} data-dim={dataDim}>
      <SessionBar
        session={session}
        hasHero={hasHero}
        strategy={strategy}
        class="lg:col-span-3 lg:row-start-1"
      />
      <div class="flex flex-col gap-4 lg:col-span-2 lg:row-start-2">
        <TrackStrip race={race} />
      </div>
      <AheadBehind race={race} class="lg:col-span-2 lg:row-start-3" />
      <PitPlan
        race={race}
        strategy={strategy}
        scope={liveScope}
        connection={connection}
        class="lg:col-start-3 lg:row-span-4 lg:row-start-2"
      />
      <div class="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1.3fr] md:gap-6 lg:contents">
        <AroundUs race={race} class="lg:row-start-4" />
        <Standings race={race} scope={shownScope} onScope={chooseScope} class="lg:row-start-4" />
      </div>
      <EventFeed race={race} scope={eventScope} class="lg:col-span-2 lg:row-start-5" />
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

function TrackStrip({ race }: { race: Race }) {
  if (!race.value) return null;
  const dots = stripDots(race.value);
  const trouble = dots.filter((d) => d.kind === 'trouble').length;
  const summary = `${dots.length} cars on track${trouble ? `, ${trouble} in trouble` : ''}`;

  return (
    // From lg the title sits beside the strip, to leave the lists room.
    <Plate title="Track" class="py-3 lg:flex lg:items-center lg:gap-4">
      <div
        role="img"
        aria-label={summary}
        class="relative mt-2 h-6 rounded-theme-sm bg-surface-alt lg:mt-0 lg:flex-1"
      >
        <span aria-hidden="true" class="absolute inset-y-0 left-0 w-0.5 bg-text" />
        {dots.map((dot) => (
          <Dot key={dot.carIdx} kind={dot.kind} left={dot.left} />
        ))}
      </div>
    </Plate>
  );
}

/** One car on the strip. */
function Dot({ kind, left }: { kind: DotKind; left: string }) {
  return (
    <span
      data-kind={kind}
      class={cn(
        'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-void',
        DOT_CLASS[kind],
      )}
      style={{ left }}
    />
  );
}

/** The cars directly ahead and behind in our class: gap, and whether it is shrinking or growing. */
function AheadBehind({ race, class: className }: { race: Race; class?: string }) {
  // Unclassified (before the start, or not yet scored), "leading" and "last" would both be wrong.
  const shown = useComputed(() => Boolean(race.value?.hero && race.value.hero.classPosition > 0));
  if (!shown.value) return null;
  return (
    <section
      aria-label="Ahead / Behind"
      class={cn('ht-plate grid gap-4 md:grid-cols-2 md:gap-6 lg:py-3', className)}
    >
      <BattleSide race={race} side="ahead" />
      <BattleSide race={race} side="behind" />
    </section>
  );
}

function BattleSide({ race, side }: { race: Race; side: Side }) {
  const title = side === 'ahead' ? 'Ahead' : 'Behind';
  const gap = useComputed<HeroGap | null>(() => (race.value ? heroGaps(race.value)[side] : null));
  const has = useComputed(() => gap.value !== null);
  const carNumber = useComputed(() => `#${gap.value?.car.carNumber ?? ''}`);
  const driver = useComputed(() => gap.value?.car.driverName ?? '');
  // Our car's field entry, which carries its pace the same way theirs does.
  const us = useComputed(() => {
    const hero = race.value?.hero;
    return hero ? (race.value?.field?.[hero.carIdx] ?? hero) : null;
  });
  const distance = useComputed(() =>
    gap.value && us.value
      ? gapLabel(side, us.value, gap.value.car, gap.value.pair.gapSeconds)
      : UNKNOWN,
  );
  const recent = useComputed(() =>
    gap.value && us.value ? pace(side, us.value, gap.value.car) : null,
  );
  const paceText = useComputed(() => recent.value?.text ?? '');
  const paceTone = useComputed(() => recent.value?.tone ?? 'muted');
  const paceClass = useComputed(() =>
    cn('mt-1 mb-0 text-sm tabular-nums', TREND_CLASS[paceTone.value]),
  );
  const live = useComputed(() =>
    gap.value ? trend(side, gap.value.pair, { padded: true }) : null,
  );
  const trendText = useComputed(() => live.value?.text ?? '');
  const tone = useComputed(() => live.value?.tone ?? 'muted');
  const toneClass = useComputed(() => cn('mt-1 mb-0 text-sm', TREND_CLASS[tone.value]));

  if (!has.value) {
    return (
      <div>
        <h2 class="ht-plate-title">{title}</h2>
        <p class="mt-2 mb-0 text-sm text-text-muted">
          {side === 'ahead' ? 'Leading the class' : 'Last in class'}
        </p>
      </div>
    );
  }
  return (
    <div data-side={side} class="min-w-0">
      <h2 class="ht-plate-title">{title}</h2>
      <p class="mt-2 mb-0 flex items-baseline gap-2">
        <span aria-hidden="true" class="text-text-muted">
          {side === 'ahead' ? '▲' : '▼'}
        </span>
        <span class="font-semibold">{carNumber}</span>
        <span class="min-w-0 flex-1 truncate text-text-muted">{driver}</span>
        <span class="font-semibold tabular-nums">{distance}</span>
      </p>
      <p data-pace={paceTone} class={paceClass}>
        {paceText}
      </p>
      <p data-tone={tone} class={toneClass}>
        {trendText}
      </p>
    </div>
  );
}

function StatusText({ status, tone }: { status: string; tone: StatusTone }) {
  if (!status) return null;
  return (
    <span
      class={cn('text-xs font-bold tracking-widest whitespace-nowrap', STATUS_TONE_CLASS[tone])}
    >
      {status}
    </span>
  );
}

function AroundUs({ race, class: className }: { race: Race; class?: string }) {
  const hero = race.value?.hero ?? null;
  const rows = race.value ? aroundUs(race.value).map((row) => aroundView(row, hero)) : [];
  return (
    <Plate title="Around us" class={cn(LIST_PLATE, className)}>
      {rows.length === 0 ? (
        <Message>No car to follow.</Message>
      ) : (
        <div class={cn('mt-3', LIST_SCROLL)}>
          <table class="w-full border-collapse text-sm">
            <tbody>
              {rows.map((v) => (
                <AroundRow key={v.carIdx} {...v} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Plate>
  );
}

/** One car around us, from its display values. */
function AroundRow(v: AroundView) {
  return (
    <tr data-us={v.isUs || undefined} class={cn(v.isUs && 'bg-brand-900 text-brand-400')}>
      <td class={cn('px-2 py-1 font-semibold', v.otherClass && 'text-chip-ring-blue')}>
        <span aria-label={v.positionLabel}>{v.position}</span>
      </td>
      <td class="w-full truncate px-2 py-1">
        <span class="font-semibold">#{v.carNumber}</span>{' '}
        <span class={cn(!v.isUs && 'text-text-muted')}>{v.name}</span>
      </td>
      <td class="px-2 py-1 text-right tabular-nums">{v.gap}</td>
      <td class="px-2 py-1 text-right text-xs font-bold">{v.lapTag}</td>
      <td class="px-2 py-1 text-right">
        <StatusText status={v.status} tone={v.statusTone} />
      </td>
    </tr>
  );
}

function Standings({
  race,
  scope: shownScope,
  onScope,
  class: className,
}: {
  race: Race;
  class?: string;
  /** null: one class (or no player car), so no toggle. */
  scope: ReadonlySignal<StandingsScope | null>;
  onScope: (scope: StandingsScope) => void;
}) {
  const scope = shownScope.value;
  const rows = race.value ? standings(race.value, scope ?? 'all').map(standingView) : [];
  const scroller = useRef<HTMLDivElement>(null);
  const hasUs = rows.some((v) => v.isUs);

  // Our row in view when it first shows and when the scope changes; after that the scroll position is the user's,
  // so a push never moves it.
  useEffect(() => {
    const list = scroller.current;
    if (!list) return;
    let placed = -1;
    const centre = () => {
      const row = list.querySelector<HTMLElement>('tr[data-us]');
      if (!row) return;
      list.scrollTop = rowScrollTop(list, row);
      placed = list.scrollTop;
    };
    centre();
    // Web fonts arriving after the first show change the row heights; centre again unless the user has scrolled.
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live && list.scrollTop === placed) centre();
    });
    return () => {
      live = false;
    };
  }, [hasUs, scope]);
  return (
    <Plate
      title="Standings"
      class={cn(LIST_PLATE, className)}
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
      <div ref={scroller} class={cn('mt-3', LIST_SCROLL)}>
        <table class="w-full border-collapse text-sm">
          {/* Pinned while the rows scroll, on the plate's upper colour. */}
          <thead class="lg:sticky lg:top-0 lg:z-10 lg:bg-surface-raised">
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
            {rows.map((v) => (
              <StandingRow key={v.carIdx} {...v} />
            ))}
          </tbody>
        </table>
      </div>
    </Plate>
  );
}

/** One car in the standings, from its display values. */
function StandingRow(v: StandingView) {
  return (
    <tr
      data-us={v.isUs || undefined}
      data-trouble={v.trouble || undefined}
      class={cn(
        v.isUs && 'bg-brand-900 text-brand-400',
        v.trouble && 'shadow-[inset_3px_0_0_var(--color-danger-500)]',
      )}
    >
      <td class="px-2 py-1 font-semibold">{v.position}</td>
      <td class="w-full max-w-0 truncate px-2 py-1">
        <span class="font-semibold">#{v.carNumber}</span>{' '}
        <span class={cn(!v.isUs && 'text-text-muted')}>{v.driver}</span>
      </td>
      <td class="px-2 py-1 text-right tabular-nums">{v.gap}</td>
      <td class="hidden px-2 py-1 text-right tabular-nums xl:table-cell">{v.interval}</td>
      <td class="hidden px-2 py-1 text-right tabular-nums xl:table-cell">{v.last}</td>
      <td
        class={cn(
          'hidden px-2 py-1 text-right tabular-nums xl:table-cell',
          v.fastest && 'text-brand-500',
        )}
      >
        {v.best}
      </td>
      <td class="hidden px-2 py-1 text-right tabular-nums xl:table-cell">{v.pits}</td>
      <td class="px-2 py-1 text-right">
        <StatusText status={v.status} tone={v.statusTone} />
      </td>
    </tr>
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
    if (Array.isArray(stored))
      return new Set(stored.filter((id): id is EventChip => CHIP_IDS.has(id)));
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
function EventFeed({
  race: raceSignal,
  scope,
  class: className,
}: {
  race: Race;
  scope: ReadonlySignal<StandingsScope>;
  class?: string;
}) {
  const events = useRaceEvents();
  // Storage is read once, not on every push.
  const chipsSignal = useMemo(() => signal(readChips()), []);
  const race = raceSignal.value;
  const chips = chipsSignal.value;
  const connected = events.connected.value;

  const toggle = (id: EventChip) => {
    const next = new Set(chips);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    chipsSignal.value = next;
    writeChips(next);
  };

  if (!race) return null;
  const shown = visibleEvents(events.log.value.events, { chips, scope: scope.value, race });

  return (
    <Plate
      title="Events"
      class={cn(LIST_PLATE, className)}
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
      {!connected && (
        <p class="mt-3 mb-0 text-sm text-text-muted">
          Live events need the connection to the server.
        </p>
      )}
      {shown.length === 0 ? (
        <Message>No events yet</Message>
      ) : (
        <ol
          aria-label="Race events, newest first"
          class={cn('mt-3 max-h-64 overflow-y-auto lg:max-h-none', LIST_SCROLL)}
        >
          {shown.map((event, i) => {
            const { text, tone } = describeEvent(event, race);
            return (
              <li
                key={`${event.sessionTime}-${event.type}-${i}`}
                class="flex gap-4 border-b border-border-lo py-1 text-sm"
              >
                <span class="w-28 shrink-0 text-text-muted tabular-nums">
                  {formatEventTime(event)}
                </span>
                <span class={TONE_CLASS[tone]}>{text}</span>
              </li>
            );
          })}
        </ol>
      )}
    </Plate>
  );
}
