import type { RaceState, StrategySnapshot } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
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
  race: RaceState | null;
  strategy: StrategySnapshot | null;
  class?: string;
}

/** Our stop plan and what pitting now would cost (Docs/Specs/race-control-pit-plan.md). */
export function PitPlan({ race, strategy, class: className }: PitPlanProps) {
  const track = race?.session?.trackName ?? 'unknown';
  const [stored, setStored] = useState<StoredLoss>(() => readStoredLoss(track));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => setStored(readStoredLoss(track)), [track]);

  const measured = measurePitLoss(strategy);
  const measuredSeconds = measured?.seconds ?? null;
  const measuredLap = measured?.lap ?? null;
  // A fresh measurement is kept per track: strategy carries only the last 20 laps.
  useEffect(() => {
    if (measuredSeconds === null) return;
    if (stored.measured === measuredSeconds && stored.measuredLap === measuredLap) return;
    const next = { ...stored, measured: measuredSeconds, measuredLap };
    writeStoredLoss(track, next);
    setStored(next);
  }, [measuredSeconds, measuredLap, stored, track]);

  const save = (next: StoredLoss) => {
    writeStoredLoss(track, next);
    setStored(next);
    setEditing(false);
  };

  if (!race?.hero) {
    return (
      <Shell class={className}>
        <Muted>No car to plan for.</Muted>
      </Shell>
    );
  }
  if (!strategy) {
    return (
      <Shell class={className}>
        <Muted>No pit plan without our car's fuel data.</Muted>
      </Shell>
    );
  }

  const rec = strategy.pit.recommendation;
  const pit = pitIn(strategy);
  const finish = finishLine(rec);
  const check = menuCheck(strategy);
  const missing = missingLine(rec);
  const last = lastStopLine(strategy.pit.lastStop);
  const loss = resolvePitLoss(measured, stored);
  const rejoin = loss ? pitRejoin(race, loss.seconds) : null;
  const showEditor = editing || !loss;

  return (
    <Shell class={className}>
      <div class="mt-3 flex flex-wrap gap-x-8 gap-y-3">
        <Readout label="Pit in" value={pit.value} unit={pit.unit} tone={pit.tone ?? undefined} />
        <Readout
          label="Add"
          value={rec.suggestedAdd === null ? UNKNOWN : rec.suggestedAdd.toFixed(1)}
          unit="litres"
        />
      </div>

      <p class={cn('mt-4 mb-0 font-semibold', TONE_CLASS[finish.tone])}>{finish.text}</p>
      <p class="mt-2 mb-0 text-sm">
        {menuLine(strategy.pit.service)}
        {check && <span class="font-semibold text-warning-500"> · {check}</span>}
      </p>
      {missing && <p class="mt-2 mb-0 text-sm text-text-muted">{missing}</p>}

      <section aria-label="Pit now" class="mt-4 border-t border-border-lo pt-4">
        <h3 class="ht-plate-title">Pit now</h3>
        {loss && rejoin ? (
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
        ) : (
          <Muted>Set the pit loss to see where you'd rejoin.</Muted>
        )}

        <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-text-muted">
          {loss && <span>{lossLine(loss)}</span>}
          {!showEditor && (
            <button
              type="button"
              class="cursor-pointer rounded-theme-sm text-brand-500 underline focus-visible:outline-2 focus-visible:outline-brand-500"
              onClick={() => {
                setDraft(loss ? loss.seconds.toFixed(1) : '');
                setEditing(true);
              }}
            >
              edit
            </button>
          )}
        </div>

        {showEditor && (
          <form
            class="mt-2 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              // Read the field itself: the draft state can lag a submit that follows the last keystroke.
              const field = e.currentTarget.elements.namedItem('loss');
              const seconds = Number.parseFloat(field instanceof HTMLInputElement ? field.value : draft);
              if (Number.isFinite(seconds) && seconds > 0) save({ ...stored, manual: seconds });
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
              onInput={(e) => setDraft(e.currentTarget.value)}
              class="w-28 rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500"
            />
            <button type="submit" class="ht-navkey cursor-pointer px-2.5 py-1 text-xs">
              Save
            </button>
            {stored.manual !== null && (
              <button
                type="button"
                class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
                onClick={() => save({ ...stored, manual: null })}
              >
                Use measured
              </button>
            )}
          </form>
        )}

        {loss && (
          <p class="mt-2 mb-0 text-xs text-text-muted">
            Estimate: assumes nobody else stops; service time as at the measured stop.
          </p>
        )}
      </section>

      {last && (
        <section aria-label="Last stop" class="mt-4 border-t border-border-lo pt-4">
          <h3 class="ht-plate-title">Last stop</h3>
          <p class="mt-2 mb-0 text-sm">{last}</p>
        </section>
      )}
    </Shell>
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

function Readout({ label, value, unit, tone }: { label: string; value: string; unit: string; tone?: Tone }) {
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
  return (
    <section aria-label="Pit plan" class={cn('ht-plate [--edge:var(--color-brand-500)]', className)}>
      <h2 class="ht-plate-title">Pit plan</h2>
      {children}
    </section>
  );
}

function Muted({ children }: { children: ComponentChildren }) {
  return <p class="mt-3 mb-0 text-text-muted">{children}</p>;
}
