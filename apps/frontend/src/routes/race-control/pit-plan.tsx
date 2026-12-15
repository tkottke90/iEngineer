import type { RaceState, StrategySnapshot } from '@iracing-engineer/types';
import { batch, useComputed, useSignal, useSignalEffect, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import { cn } from '@/utilities/cn';
import { pitIn, UNKNOWN, type Tone } from './driver-view.utils';
import {
  finishLine,
  lastStopLine,
  lossLine,
  measurePitLoss,
  menuCheck,
  menuLine,
  missingLine,
  pitRejoin,
  readStoredLoss,
  resolvePitLoss,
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

interface PitPlanProps {
  race: ReadonlySignal<RaceState | null>;
  strategy: ReadonlySignal<StrategySnapshot | null>;
  class?: string;
}

/** Our stop plan and what pitting now would cost (Docs/Specs/race-control-pit-plan.md). */
export function PitPlan({ race, strategy, class: className }: PitPlanProps) {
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

  const state = useComputed(() => (!race.value?.hero ? 'no-car' : !strategy.value ? 'no-strategy' : 'ready'));
  const rec = useComputed(() => strategy.value?.pit.recommendation ?? null);
  const pit = useComputed(() => pitIn(strategy.value));
  const pitValue = useComputed(() => pit.value.value);
  const pitUnit = useComputed(() => pit.value.unit);
  const pitTone = useComputed(() => pit.value.tone ?? undefined);
  const add = useComputed(() => {
    const litres = rec.value?.suggestedAdd ?? null;
    return litres === null ? UNKNOWN : litres.toFixed(1);
  });
  const finish = useComputed(() => (rec.value ? finishLine(rec.value) : null));
  const finishText = useComputed(() => finish.value?.text ?? '');
  const finishClass = useComputed(() => cn('mt-4 mb-0 font-semibold', finish.value && TONE_CLASS[finish.value.tone]));
  const menu = useComputed(() => (strategy.value ? menuLine(strategy.value.pit.service) : ''));
  const check = useComputed(() => (strategy.value ? (menuCheck(strategy.value) ?? '') : ''));
  const missing = useComputed(() => (rec.value ? (missingLine(rec.value) ?? '') : ''));
  const last = useComputed(() => (strategy.value ? (lastStopLine(strategy.value.pit.lastStop) ?? '') : ''));
  const loss = useComputed(() => resolvePitLoss(measured.value, stored.value));
  const lossSeconds = useComputed(() => loss.value?.seconds ?? null);
  const lossText = useComputed(() => (loss.value ? lossLine(loss.value) : ''));
  const hasLoss = useComputed(() => loss.value !== null);
  const showEditor = useComputed(() => editing.value || !hasLoss.value);
  const hasManual = useComputed(() => stored.value.manual !== null);
  const hasCheck = useComputed(() => Boolean(check.value));
  const hasMissing = useComputed(() => Boolean(missing.value));
  const hasLast = useComputed(() => Boolean(last.value));

  if (state.value === 'no-car') {
    return (
      <Shell class={className}>
        <Muted>No car to plan for.</Muted>
      </Shell>
    );
  }
  if (state.value === 'no-strategy') {
    return (
      <Shell class={className}>
        <Muted>No pit plan without our car's fuel data.</Muted>
      </Shell>
    );
  }

  return (
    <Shell class={className}>
      <div class="mt-3 flex flex-wrap gap-x-8 gap-y-3">
        <Readout label="Pit in" value={pitValue} unit={pitUnit} tone={pitTone} />
        <Readout label="Add" value={add} unit="litres" />
      </div>

      <p class={finishClass}>{finishText}</p>
      <p class="mt-2 mb-0 text-sm">
        {menu}
        {hasCheck.value && <span class="font-semibold text-warning-500"> · {check}</span>}
      </p>
      {hasMissing.value && <p class="mt-2 mb-0 text-sm text-text-muted">{missing}</p>}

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
              const seconds = Number.parseFloat(field instanceof HTMLInputElement ? field.value : draft.peek());
              if (Number.isFinite(seconds) && seconds > 0) save({ ...stored.peek(), manual: seconds });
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
    </Shell>
  );
}

/** Where pitting now would put us: a list, re-rendered with each race push. */
function Rejoin({ race: raceSignal, lossSeconds }: { race: ReadonlySignal<RaceState | null>; lossSeconds: ReadonlySignal<number | null> }) {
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
        <span class="text-xs font-semibold tracking-widest text-text-muted uppercase">in class</span>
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
        <span class="font-semibold">#{car.carNumber}</span> <span class="text-text-muted">{car.driverName}</span>
        {otherClass && <span class="ml-1 text-xs font-semibold text-chip-ring-blue">other class</span>}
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

function Shell({ class: className, children }: { class?: string; children: ComponentChildren }) {
  // From lg the plate is as tall as the Spotter column; its content scrolls inside it, under the title.
  return (
    <section
      aria-label="Pit plan"
      class={cn('ht-plate [--edge:var(--color-brand-500)] lg:flex lg:min-h-0 lg:flex-col', className)}
    >
      <h2 class="ht-plate-title">Pit plan</h2>
      <div class="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">{children}</div>
    </section>
  );
}

function Muted({ children }: { children: ComponentChildren }) {
  return <p class="mt-3 mb-0 text-text-muted">{children}</p>;
}
