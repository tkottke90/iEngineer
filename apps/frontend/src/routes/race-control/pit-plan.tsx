import type {
  LiveScope,
  PitRecommendation,
  RaceState,
  StrategySnapshot,
} from '@iracing-engineer/types';
import {
  batch,
  useComputed,
  useSignal,
  useSignalEffect,
  type ReadonlySignal,
} from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { LapHistoryModel } from '@/models/lap-history.model';
import { useFuelSettings } from '@/services/fuel-settings.service';
import type { SocketStatus } from '@/services/socket';
import { cn } from '@/utilities/cn';
import { useStableComputed } from '@/utilities/signals';
import {
  confidenceLine,
  fuelLevelLine,
  hasTelemetry,
  lastLapPart,
  NO_TELEMETRY,
  pitIn,
  UNKNOWN,
  type Tone,
} from './driver-view.utils';
import { ClearRepair } from './clear-repair';
import { LapHistory } from './lap-history';
import {
  estimateLine,
  finishLine,
  lastStopLine,
  lossLine,
  measurePitLoss,
  menuCheck,
  menuKnown,
  menuLine,
  repairLine,
  workingsOf,
  pitRejoin,
  readStoredLoss,
  resolvePitLoss,
  settingsLine,
  writeStoredLoss,
  type PlanTone,
  type RejoinNeighbour,
  type StoredLoss,
} from './pit-plan.utils';

const TONE_CLASS: Record<PlanTone, string> = {
  good: 'text-brand-500',
  warn: 'text-warning-500',
  bad: 'text-danger-500',
  neutral: 'text-text',
};

interface PlanBodyProps {
  race: ReadonlySignal<RaceState | null>;
  strategy: ReadonlySignal<StrategySnapshot | null>;
  /** The followed session and car (`live:scope`): the Laps tab's, and what a clear of the held repair names. */
  scope: ReadonlySignal<LiveScope | null>;
}

interface PitPlanProps extends PlanBodyProps {
  connection: ReadonlySignal<SocketStatus>;
  class?: string;
  /** Tests pass their own; otherwise one is made for the plate's lifetime. */
  laps?: LapHistoryModel;
}

type PitTab = 'plan' | 'laps';

const TABS: { tab: PitTab; label: string }[] = [
  { tab: 'plan', label: 'Plan' },
  { tab: 'laps', label: 'Laps' },
];

/** The plate's heading names what the chosen tab shows; the region stays "Pit plan" for screen readers and tests. */
const HEADINGS: Record<PitTab, string> = { plan: 'Pit Plan', laps: 'Lap Overview' };

const TAB_KEY = 'iengineer.race-control.pit-tab';

export function readPitTab(): PitTab {
  try {
    return localStorage.getItem(TAB_KEY) === 'laps' ? 'laps' : 'plan';
  } catch {
    return 'plan';
  }
}

function rememberPitTab(tab: PitTab): void {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    // Storage unavailable: the tab still applies to this page.
  }
}

/**
 * The Pit plan plate: the plan, and our laps by stint (Docs/Specs/race-control-lap-history.md §3), as two tabs. The
 * plan stays mounted while Laps is shown: it records the measured pit loss as laps come in.
 */
export function PitPlan({
  race,
  strategy,
  scope,
  connection,
  class: className,
  laps: given,
}: PitPlanProps) {
  const tab = useSignal<PitTab>(readPitTab());
  const heroStint = useComputed(() => race.value?.hero?.stintNo ?? null);
  const model = useRef<LapHistoryModel | null>(null);
  model.current ??= given ?? new LapHistoryModel({ scope, connection, heroStint, strategy });
  const laps = model.current;
  useEffect(() => laps.start(), [laps]);
  useSignalEffect(() => {
    laps.shown.value = tab.value === 'laps';
  });

  const buttons = useRef<Partial<Record<PitTab, HTMLButtonElement | null>>>({});
  const choose = (next: PitTab, focus = false) => {
    tab.value = next;
    rememberPitTab(next);
    if (focus) buttons.current[next]?.focus();
  };
  const current = tab.value;

  return (
    <section
      aria-label="Pit plan"
      class={cn(
        'ht-plate [--edge:var(--color-brand-500)] lg:flex lg:min-h-0 lg:flex-col',
        className,
      )}
    >
      <div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <h2 class="ht-plate-title">{HEADINGS[current]}</h2>
        <div
          role="tablist"
          aria-label="Pit plan"
          class="flex gap-4 border-b border-border-lo"
          onKeyDown={(e) => {
            const i = TABS.findIndex((t) => t.tab === current);
            const to =
              e.key === 'ArrowRight'
                ? (i + 1) % TABS.length
                : e.key === 'ArrowLeft'
                  ? (i - 1 + TABS.length) % TABS.length
                  : e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? TABS.length - 1
                      : null;
            if (to === null) return;
            e.preventDefault();
            choose(TABS[to].tab, true);
          }}
        >
          {TABS.map((t) => (
            <button
              key={t.tab}
              ref={(el) => {
                buttons.current[t.tab] = el;
              }}
              type="button"
              role="tab"
              id={`pit-tab-${t.tab}`}
              aria-selected={current === t.tab}
              aria-controls={`pit-panel-${t.tab}`}
              tabIndex={current === t.tab ? 0 : -1}
              class={cn(
                '-mb-px cursor-pointer border-b-2 pb-1 text-xs font-semibold tracking-widest uppercase',
                current === t.tab
                  ? 'border-brand-500 text-text'
                  : 'border-transparent text-text-muted hover:text-text',
              )}
              onClick={() => choose(t.tab)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div
        role="tabpanel"
        id="pit-panel-plan"
        aria-labelledby="pit-tab-plan"
        hidden={current !== 'plan'}
        class={PANEL}
      >
        <PlanBody race={race} strategy={strategy} scope={scope} />
      </div>
      {current === 'laps' && (
        <div role="tabpanel" id="pit-panel-laps" aria-labelledby="pit-tab-laps" class={PANEL}>
          <LapHistory model={laps} strategy={strategy} scope={scope} />
        </div>
      )}
    </section>
  );
}

// From lg the plate is as tall as the Spotter column; the chosen panel scrolls inside it, under the title and tabs.
const PANEL = 'lg:min-h-0 lg:flex-1 lg:overflow-y-auto';

/** Our stop plan and what pitting now would cost (Docs/Specs/race-control-pit-plan.md): the Plan tab. */
function PlanBody({ race, strategy, scope }: PlanBodyProps) {
  const track = useComputed(() => race.value?.session?.trackName ?? 'unknown');
  // The plate renders rarely (only when a section appears or goes), so this read is not per push.
  const stored = useSignal<StoredLoss>(readStoredLoss(track.peek()));
  const loadedFor = useRef(track.peek());
  const editing = useSignal(false);
  const draft = useSignal('');

  const measured = useComputed(() => measurePitLoss(strategy.value));
  const measuredSeconds = useComputed(() => measured.value?.seconds ?? null);
  const measuredLap = useComputed(() => measured.value?.lap ?? null);
  // Reload on a track change, and keep a fresh measurement per track: strategy carries only the last 20 laps.
  useSignalEffect(() => {
    const t = track.value;
    const seconds = measuredSeconds.value;
    const lap = measuredLap.value;
    let next = loadedFor.current === t ? stored.peek() : readStoredLoss(t);
    loadedFor.current = t;
    if (seconds !== null && (next.measured !== seconds || next.measuredLap !== lap)) {
      next = { ...next, measured: seconds, measuredLap: lap };
      writeStoredLoss(t, next);
    }
    stored.value = next;
  });

  const save = (next: StoredLoss) =>
    batch(() => {
      writeStoredLoss(track.peek(), next);
      stored.value = next;
      editing.value = false;
    });

  const state = useComputed(() => {
    const hero = race.value?.hero;
    if (!hero) return 'no-car';
    // Another car than the player's has no fuel data to plan with (Docs/Specs/live-views.md §4).
    if (!hasTelemetry(hero)) return 'no-telemetry';
    return strategy.value ? 'ready' : 'no-strategy';
  });
  const rec = useComputed(() => strategy.value?.pit.recommendation ?? null);
  const pit = useComputed(() => pitIn(strategy.value));
  const pitValue = useComputed(() => pit.value.value);
  // An estimate (no in-car fuel) is labelled on the numbers it drives (Docs/Specs/pit-plan-fuel-estimate.md).
  const estimated = useComputed(() => strategy.value?.fuel.source === 'estimated');
  const est = (unit: string) => (estimated.value ? `${unit} · est.` : unit);
  const pitUnit = useComputed(() => est(pit.value.unit));
  const addUnit = useComputed(() => est('litres'));
  const basis = useComputed(() =>
    strategy.value ? (estimateLine(strategy.value.fuel) ?? '') : '',
  );
  const hasBasis = useComputed(() => Boolean(basis.value));
  const needsSetting = useComputed(() => strategy.value?.fuel.source === 'none');
  const menuShown = useComputed(() =>
    strategy.value ? menuKnown(strategy.value.pit.service) : false,
  );
  const pitTone = useComputed(() => pit.value.tone ?? undefined);
  const add = useComputed(() => {
    const litres = rec.value?.suggestedAdd ?? null;
    return litres === null ? UNKNOWN : litres.toFixed(1);
  });
  const finish = useComputed(() => (rec.value ? finishLine(rec.value) : null));
  const finishText = useComputed(() => finish.value?.text ?? '');
  const finishClass = useComputed(() =>
    cn('mt-4 mb-0 font-semibold', finish.value && TONE_CLASS[finish.value.tone]),
  );
  const menu = useComputed(() => (strategy.value ? menuLine(strategy.value.pit.service) : ''));
  const check = useComputed(() => (strategy.value ? (menuCheck(strategy.value) ?? '') : ''));
  const held = useComputed(() => strategy.value?.pit.heldRepair ?? null);
  // The repair time shows while it is held, though the menu around it, and the whole plan, is gone with the driver out of the car.
  const repairsShown = useComputed(() => menuShown.value || held.value !== null);
  const repairs = useComputed(() =>
    strategy.value
      ? repairLine(strategy.value.pit.service, held.value, strategy.value.computedAt)
      : '',
  );
  const last = useComputed(() =>
    strategy.value ? (lastStopLine(strategy.value.pit.lastStop) ?? '') : '',
  );
  const loss = useComputed(() => resolvePitLoss(measured.value, stored.value));
  const lossSeconds = useComputed(() => loss.value?.seconds ?? null);
  const lossText = useComputed(() => (loss.value ? lossLine(loss.value) : ''));
  const hasLoss = useComputed(() => loss.value !== null);
  const showEditor = useComputed(() => editing.value || !hasLoss.value);
  const hasManual = useComputed(() => stored.value.manual !== null);
  const hasCheck = useComputed(() => Boolean(check.value));
  const hasLast = useComputed(() => Boolean(last.value));

  if (state.value === 'no-car') {
    return (
      <>
        <Muted>No car to plan for.</Muted>
      </>
    );
  }
  if (state.value === 'no-telemetry') {
    return (
      <>
        <Muted>No pit plan: {NO_TELEMETRY.toLowerCase()}.</Muted>
        {held.value && (
          <p class="mt-1 mb-0 text-sm">
            {repairs}
            <ClearRepair held={held} scope={scope} />
          </p>
        )}
      </>
    );
  }
  if (state.value === 'no-strategy') {
    return (
      <>
        <Muted>No pit plan without our car's fuel data.</Muted>
      </>
    );
  }

  return (
    <>
      <div class="mt-3 flex flex-wrap gap-x-8 gap-y-3">
        <Readout label="Pit in" value={pitValue} unit={pitUnit} tone={pitTone} />
        <Readout label="Add" value={add} unit={addUnit} />
      </div>
      {hasBasis.value && <p class="mt-2 mb-0 text-xs text-text-muted">{basis}</p>}

      <p class={finishClass}>{finishText}</p>
      {menuShown.value && (
        <p class="mt-2 mb-0 text-sm">
          {menu}
          {hasCheck.value && <span class="font-semibold text-warning-500"> · {check}</span>}
        </p>
      )}
      {repairsShown.value && (
        <p class="mt-1 mb-0 text-sm">
          {repairs}
          <ClearRepair held={held} scope={scope} />
        </p>
      )}
      <Workings rec={rec} />

      <FuelSection strategy={strategy} prompt={needsSetting} />

      <section aria-label="Pit now" class="mt-4 border-t border-border-lo pt-4">
        <h3 class="ht-plate-title">Pit now</h3>
        <Rejoin race={race} lossSeconds={lossSeconds} />

        <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-text-muted">
          {hasLoss.value && <span>{lossText}</span>}
          {!showEditor.value && (
            <button
              type="button"
              class="cursor-pointer rounded-theme-sm text-brand-500 underline focus-visible:outline-2 focus-visible:outline-brand-500"
              onClick={() =>
                batch(() => {
                  draft.value = loss.peek()?.seconds.toFixed(1) ?? '';
                  editing.value = true;
                })
              }
            >
              edit
            </button>
          )}
        </div>

        {showEditor.value && (
          <form
            class="mt-2 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              // Read the field itself: the draft can lag a submit that follows the last keystroke.
              const field = e.currentTarget.elements.namedItem('loss');
              const seconds = Number.parseFloat(
                field instanceof HTMLInputElement ? field.value : draft.peek(),
              );
              if (Number.isFinite(seconds) && seconds > 0)
                save({ ...stored.peek(), manual: seconds });
            }}
          >
            <input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              name="loss"
              aria-label="Pit loss in seconds"
              placeholder="Pit loss, s"
              value={draft}
              onInput={(e) => {
                draft.value = e.currentTarget.value;
              }}
              class="w-28 rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500"
            />
            <button type="submit" class="ht-navkey cursor-pointer px-2.5 py-1 text-xs">
              Save
            </button>
            {hasManual.value && (
              <button
                type="button"
                class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
                onClick={() => save({ ...stored.peek(), manual: null })}
              >
                Use measured
              </button>
            )}
          </form>
        )}

        {hasLoss.value && (
          <p class="mt-2 mb-0 text-xs text-text-muted">
            Estimate: assumes nobody else stops; service time as at the measured stop.
          </p>
        )}
      </section>

      {hasLast.value && (
        <section aria-label="Last stop" class="mt-4 border-t border-border-lo pt-4">
          <h3 class="ht-plate-title">Last stop</h3>
          <p class="mt-2 mb-0 text-sm">{last}</p>
        </section>
      )}
    </>
  );
}

const NO_WORKINGS = { items: [] as string[], missing: [] as string[] };

/**
 * What the recommendation assumed, as the server words it, and what it is missing
 * (Docs/Specs/race-control-pit-plan-workings.md §1). Open by itself while an input is missing; a user's choice then wins.
 */
function Workings({ rec }: { rec: ReadonlySignal<PitRecommendation | null> }) {
  const userChoice = useSignal<boolean | null>(null);
  // The recommendation is a new object on every push; keep the lists while their words are the same.
  const workings = useStableComputed(() => (rec.value ? workingsOf(rec.value) : NO_WORKINGS));
  const { items, missing } = workings.value;
  if (items.length === 0 && missing.length === 0) return null;

  const open = userChoice.value ?? missing.length > 0;
  return (
    <details
      open={open}
      class="mt-3"
      onToggle={(e) => {
        // The browser also fires toggle when `open` is first set: record only a change the user made.
        const now = e.currentTarget.open;
        if (now !== open) userChoice.value = now;
      }}
    >
      <summary class="cursor-pointer text-sm font-semibold">How this was worked out</summary>
      <ul class="mt-2 mb-0 flex list-disc flex-col gap-1 pl-5 text-xs text-text-muted">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
        {missing.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </details>
  );
}

const FIELD =
  'w-24 rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';
const KEY =
  'ht-navkey cursor-pointer px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';

/** Litres from a field: empty is null (not set); anything else must be a number above 0. */
function litres(form: HTMLFormElement, name: string): number | null | 'invalid' {
  const field = form.elements.namedItem(name);
  const text = field instanceof HTMLInputElement ? field.value.trim() : '';
  if (text === '') return null;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) && value > 0 ? value : 'invalid';
}

/**
 * Fuel per lap and what a stop leaves, per car and track, shared by every browser (`/api/v1/fuel-settings/current`).
 * The estimate uses them when no in-car fuel arrives.
 */
function FuelSection({
  strategy,
  prompt,
}: {
  strategy: ReadonlySignal<StrategySnapshot | null>;
  /** No estimate yet: ask for fuel per lap, with the form open. */
  prompt: ReadonlySignal<boolean>;
}) {
  const fuel = useFuelSettings();
  const editing = useSignal(false);
  const invalid = useSignal(false);
  const perLapField = useRef<HTMLInputElement>(null);
  const sessionKey = useComputed(() => strategy.value?.sessionKey ?? null);
  // The setting belongs to the session's car and track: read it again when the session changes.
  useSignalEffect(() => {
    void sessionKey.value;
    void fuel.reload();
  });
  const measured = useComputed(() => {
    const f = strategy.value?.fuel;
    return f?.perLapSource === 'measured' && f.perLapAverage !== null ? f.perLapAverage : null;
  });
  const summary = useComputed(() => settingsLine(fuel.settings.value));
  // The fuel figures and how far to trust them (Docs/Specs/race-control-fuel-detail.md §1).
  const detail = useComputed(() => {
    const f = strategy.value?.fuel;
    if (!f) return '';
    const average = f.perLapAverage === null ? null : `${f.perLapAverage.toFixed(2)}/lap`;
    return [fuelLevelLine(f), average, lastLapPart(f)].filter(Boolean).join(' · ');
  });
  const hasDetail = useComputed(() => Boolean(detail.value));
  const confidence = useComputed(() => (strategy.value ? confidenceLine(strategy.value.fuel) : ''));
  const hasConfidence = useComputed(() => Boolean(confidence.value));
  const open = useComputed(() => editing.value || (prompt.value && summary.value === null));
  const settings = fuel.settings.value;
  const error = invalid.value ? 'Enter litres above 0, or leave it empty' : fuel.error.value;

  const submit = async (form: HTMLFormElement) => {
    const fuelPerLap = litres(form, 'fuel-per-lap');
    const stopFill = litres(form, 'stop-fill');
    if (fuelPerLap === 'invalid' || stopFill === 'invalid') {
      invalid.value = true;
      return;
    }
    invalid.value = false;
    if (await fuel.save({ fuelPerLap, stopFill })) editing.value = false;
  };

  return (
    <section aria-label="Fuel settings" class="mt-4 border-t border-border-lo pt-4">
      <h3 class="ht-plate-title">Fuel</h3>
      {hasDetail.value && <p class="mt-2 mb-0 text-sm tabular-nums">{detail}</p>}
      {hasConfidence.value && <p class="mt-1 mb-0 text-xs text-text-muted">{confidence}</p>}
      {prompt.value && (
        <p class="mt-2 mb-0 text-sm text-warning-500">
          Set fuel per lap to plan without in-car data
        </p>
      )}
      {!open.value && (
        <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-text-muted">
          <span>{summary.value ?? 'Nothing set for this car and track'}</span>
          <button
            type="button"
            class="cursor-pointer rounded-theme-sm text-brand-500 underline focus-visible:outline-2 focus-visible:outline-brand-500"
            onClick={() => {
              editing.value = true;
            }}
          >
            edit
          </button>
        </div>
      )}
      {open.value && (
        <form
          key={`${settings?.fuelPerLap}/${settings?.stopFill}`}
          aria-label="Fuel settings"
          class="mt-2 flex flex-col gap-2 text-xs text-text-muted"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          <label class="flex flex-wrap items-center gap-2">
            Fuel per lap
            <input
              ref={perLapField}
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              name="fuel-per-lap"
              aria-label="Fuel per lap in litres"
              placeholder="L/lap"
              defaultValue={settings?.fuelPerLap?.toString() ?? ''}
              class={FIELD}
            />
            {measured.value !== null && (
              <button
                type="button"
                class={KEY}
                onClick={() => {
                  if (perLapField.current) perLapField.current.value = measured.peek()!.toFixed(2);
                }}
              >
                Use measured ({measured.value.toFixed(2)})
              </button>
            )}
          </label>
          <label class="flex flex-wrap items-center gap-2">
            A stop leaves
            <input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              name="stop-fill"
              aria-label="Litres after a stop, empty for a full tank"
              placeholder="Full tank"
              defaultValue={settings?.stopFill?.toString() ?? ''}
              class={FIELD}
            />
          </label>
          <div class="flex flex-wrap gap-2">
            <button type="submit" class={KEY} disabled={fuel.saving.value}>
              Save
            </button>
            {summary.value !== null && (
              <button
                type="button"
                class={KEY}
                disabled={fuel.saving.value}
                onClick={() =>
                  void fuel.save({ fuelPerLap: null, stopFill: null }).then((ok) => {
                    if (ok) editing.value = false;
                  })
                }
              >
                Clear
              </button>
            )}
            {editing.value && (
              <button
                type="button"
                class={KEY}
                onClick={() => {
                  editing.value = false;
                  invalid.value = false;
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p class="mt-2 mb-0 text-xs text-danger-500">{error}</p>}
    </section>
  );
}

/** Where pitting now would put us: a list, re-rendered with each race push. */
function Rejoin({
  race: raceSignal,
  lossSeconds,
}: {
  race: ReadonlySignal<RaceState | null>;
  lossSeconds: ReadonlySignal<number | null>;
}) {
  const race = raceSignal.value;
  const seconds = lossSeconds.value;
  const rejoin = race?.hero && seconds !== null ? pitRejoin(race, seconds) : null;
  if (!race?.hero || !rejoin) return <Muted>Set the pit loss to see where you'd rejoin.</Muted>;
  return (
    <>
      <p class="mt-3 mb-0 flex items-baseline gap-2">
        <span class="ht-readout text-[clamp(1.75rem,3vw,2.5rem)]">P{rejoin.classPosition}</span>
        {rejoin.placesLost !== null && rejoin.placesLost > 0 && (
          <span class="font-bold text-danger-500">{`−${rejoin.placesLost}`}</span>
        )}
        <span class="text-xs font-semibold tracking-widest text-text-muted uppercase">
          in class
        </span>
      </p>
      <table class="mt-2 w-full border-collapse text-sm">
        <tbody>
          <NeighbourRow neighbour={rejoin.ahead} hero={race.hero.carClassId} />
          <tr>
            <td class="py-0.5 font-semibold text-brand-500">Us</td>
            <td />
          </tr>
          <NeighbourRow neighbour={rejoin.behind} hero={race.hero.carClassId} />
        </tbody>
      </table>
    </>
  );
}

function NeighbourRow({ neighbour, hero }: { neighbour: RejoinNeighbour | null; hero: number }) {
  if (!neighbour) return null;
  const { car, gapS } = neighbour;
  const otherClass = car.carClassId !== hero;
  return (
    <tr>
      <td class="py-0.5">
        <span class="font-semibold">#{car.carNumber}</span>{' '}
        <span class="text-text-muted">{car.driverName}</span>
        {otherClass && (
          <span class="ml-1 text-xs font-semibold text-chip-ring-blue">other class</span>
        )}
      </td>
      <td class="py-0.5 text-right tabular-nums">
        {gapS === null ? UNKNOWN : `${gapS >= 0 ? '+' : '−'}${Math.abs(gapS).toFixed(1)}s`}
      </td>
    </tr>
  );
}

function Readout({
  label,
  value,
  unit,
  tone,
}: {
  label: string;
  value: ReadonlySignal<string>;
  unit: string | ReadonlySignal<string>;
  tone?: ReadonlySignal<Tone | undefined>;
}) {
  return (
    <div class="flex flex-col gap-1">
      <span class="ht-readout text-[clamp(2rem,4vw,3rem)]" data-tone={tone}>
        {value}
      </span>
      <span class="text-xs font-semibold tracking-widest text-text-muted uppercase">
        {label} · {unit}
      </span>
    </div>
  );
}

function Muted({ children }: { children: ComponentChildren }) {
  return <p class="mt-3 mb-0 text-text-muted">{children}</p>;
}
