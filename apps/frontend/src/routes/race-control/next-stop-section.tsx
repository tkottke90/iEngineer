import type { LiveScope, StrategySnapshot } from '@iracing-engineer/types';
import { useComputed, useSignal, type ReadonlySignal } from '@preact/signals';
import { useStopMarks, type StopMarkState } from '@/services/stop-mark.service';
import { cn } from '@/utilities/cn';
import { useStableComputed } from '@/utilities/signals';
import { nextStopView, type NextStopView } from './next-stop.utils';

const KEY =
  'ht-navkey cursor-pointer px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';
const FIELD =
  'w-24 rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';

interface Props {
  strategy: ReadonlySignal<StrategySnapshot | null>;
  scope: ReadonlySignal<LiveScope | null>;
  /** Opens the figures drawer. */
  onFigures: () => void;
}

/**
 * The countdown to our next stop, the stops after it and what the last one did (Docs/Specs/pit-plan-next-stop.md).
 * Renders only when something reads differently, not with every push.
 */
export function NextStopSection({ strategy, scope, onFigures }: Props) {
  const computed = useStableComputed(() => nextStopView(strategy.value));
  const shown = useComputed(() => computed.value !== null);
  const marks = useStopMarks();
  if (!shown.value) return null;
  return <NextStopBody view={computed} scope={scope} marks={marks} onFigures={onFigures} />;
}

function NextStopBody({
  view: computed,
  scope,
  marks,
  onFigures,
}: {
  view: ReadonlySignal<NextStopView | null>;
  scope: ReadonlySignal<LiveScope | null>;
  marks: StopMarkState;
  onFigures: () => void;
}) {
  const view = computed.value;
  if (!view) return null;
  return (
    <>
      <section aria-label="Next stop" class="mt-3">
        <p class="m-0 text-xs font-semibold tracking-widest text-text-muted uppercase">
          {view.label}
        </p>
        <p class="m-0 flex flex-wrap items-baseline gap-x-3">
          <span
            class={cn(
              'ht-readout text-[clamp(3rem,6vw,4.5rem)]',
              view.head === 'due' && 'text-danger-500',
              view.head === 'finish' && 'text-brand-500',
            )}
          >
            {view.value}
          </span>{' '}
          <span class="text-sm">{view.unit}</span>{' '}
          <span class="ml-auto text-sm text-text-muted">{view.detail}</span>
        </p>
        {view.progress !== null && (
          <>
            <div
              role="progressbar"
              aria-label="Stint run"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={view.progress}
              class="mt-2 h-3 overflow-hidden rounded-theme-sm bg-surface-alt"
            >
              <div class="h-full bg-brand-500" style={{ width: `${view.progress}%` }} />
            </div>
            <p class="mt-1 mb-0 flex justify-between gap-2 text-xs text-text-muted">
              <span>{view.progressFrom}</span>
              <span>{view.progressOf}</span>
            </p>
          </>
        )}
        {view.warning && <p class="mt-2 mb-0 text-sm text-warning-500">{view.warning}</p>}
        {view.head === 'nothing' && (
          <button type="button" class={cn(KEY, 'mt-2')} onClick={onFigures}>
            Enter figures
          </button>
        )}
        {view.head === 'unknown-stop' && <LastStopLap scope={scope} marks={marks} />}
        {view.enteredLap !== null && (
          <details class="mt-1 text-xs text-text-muted">
            <summary class="cursor-pointer">Change the last stop's lap</summary>
            <LastStopLap scope={scope} marks={marks} />
          </details>
        )}
        {view.source && <p class="mt-1 mb-0 text-xs text-text-muted">{view.source}</p>}
      </section>

      <section aria-label="Stops ahead" class="mt-4 border-t border-border-lo pt-4">
        <h3 class="ht-plate-title">Stops ahead</h3>
        {view.ahead.length === 0 ? (
          <p class="mt-2 mb-0 text-sm text-text-muted">
            {view.head === 'finish' ? 'No more stops' : 'Not known yet'}
          </p>
        ) : (
          <table class="mt-2 w-full border-collapse text-sm tabular-nums">
            <thead class="text-xs text-text-muted">
              <tr>
                <th class="text-left font-normal" />
                <th class="text-left font-normal">Lap</th>
                <th class="text-left font-normal">In</th>
                <th class="text-left font-normal">Race time</th>
              </tr>
            </thead>
            <tbody>
              {view.ahead.map((s, i) => (
                <tr key={s.name} class={cn(i === 0 && 'font-bold text-brand-500')}>
                  <th scope="row" class="py-0.5 text-left font-semibold">
                    {s.name}
                  </th>
                  <td>{s.lap}</td>
                  <td>{s.in}</td>
                  <td>{s.at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {view.more && <p class="mt-1 mb-0 text-xs text-text-muted">{view.more}</p>}
        {view.lastStop && (
          <LastStop key={view.lastStop.lap} stop={view.lastStop} scope={scope} marks={marks} />
        )}
        <MarkError marks={marks} />
      </section>
    </>
  );
}

function MarkError({ marks }: { marks: StopMarkState }) {
  return marks.error.value ? <p class="mt-2 mb-0 text-xs text-danger-500">{marks.error}</p> : null;
}

/** A positive number from a form's field, or null. */
function numberIn(form: HTMLFormElement, name: string): number | null {
  const field = form.elements.namedItem(name);
  const value = field instanceof HTMLInputElement ? Number.parseFloat(field.value) : Number.NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

function LastStopLap({
  scope,
  marks,
}: {
  scope: ReadonlySignal<LiveScope | null>;
  marks: StopMarkState;
}) {
  return (
    <form
      aria-label="Last stop lap"
      class="mt-2 flex flex-wrap items-center gap-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const lap = numberIn(e.currentTarget, 'lap');
        const car = scope.peek();
        if (lap === null || !car) return;
        void marks.save({
          sessionKey: car.sessionKey,
          carIdx: car.carIdx!,
          lap: Math.round(lap),
          mark: 'entered',
        });
      }}
    >
      <label class="flex items-center gap-2">
        Last stop was on lap
        <input type="number" name="lap" min="1" step="1" inputMode="numeric" class={FIELD} />
      </label>
      <button type="submit" class={KEY} disabled={marks.saving.value}>
        Set
      </button>
    </form>
  );
}

function LastStop({
  stop,
  scope,
  marks,
}: {
  stop: NonNullable<NextStopView['lastStop']>;
  scope: ReadonlySignal<LiveScope | null>;
  marks: StopMarkState;
}) {
  const splashing = useSignal(false);
  const save = async (mark: 'splash' | 'none' | 'fill' | null, litres?: number) => {
    const car = scope.peek();
    if (!car) return;
    const request = {
      sessionKey: car.sessionKey,
      carIdx: car.carIdx!,
      lap: stop.lap,
      mark,
      ...(litres === undefined ? {} : { litres }),
    };
    if (await marks.save(request)) splashing.value = false;
  };
  return (
    <div role="group" aria-label="Last stop" class="mt-2 text-sm">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span>{stop.text}</span>
        <span class="flex gap-2">
          {stop.mark === 'fill' ? (
            <>
              <button
                type="button"
                class={KEY}
                onClick={() => {
                  splashing.value = !splashing.peek();
                }}
              >
                Splash
              </button>
              <button
                type="button"
                class={KEY}
                disabled={marks.saving.value}
                onClick={() => void save('none')}
              >
                Took no fuel
              </button>
            </>
          ) : (
            <button
              type="button"
              class={KEY}
              disabled={marks.saving.value}
              // The short-stop rule is overruled by saying it was a fill; a user's mark is just removed.
              onClick={() => void save(stop.auto ? 'fill' : null)}
            >
              {stop.auto ? 'It was a fill' : 'Undo'}
            </button>
          )}
        </span>
      </div>
      {splashing.value && stop.mark === 'fill' && (
        <form
          aria-label="Splash"
          class="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const litres = numberIn(e.currentTarget, 'litres');
            if (litres !== null) void save('splash', litres);
          }}
        >
          <label class="flex items-center gap-2">
            Litres added
            <input
              type="number"
              name="litres"
              min="0"
              step="0.1"
              inputMode="decimal"
              class={FIELD}
            />
          </label>
          <button type="submit" class={KEY} disabled={marks.saving.value}>
            Save
          </button>
        </form>
      )}
    </div>
  );
}
