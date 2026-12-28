import type { FuelSettings, StrategySnapshot } from '@iracing-engineer/types';
import {
  useComputed,
  useSignal,
  useSignalEffect,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals';
import { useRef } from 'preact/hooks';
import { Drawer } from '@/components/drawer';
import { lapTimeText, parseLapTime } from '@/routes/schedule/schedule.utils';
import { useFuelSettings, type FuelSettingsState } from '@/services/fuel-settings.service';
import { cn } from '@/utilities/cn';
import { useStableComputed } from '@/utilities/signals';
import { confidenceLine, fuelLevelLine, lastLapPart } from './driver-view.utils';
import { nextStopView } from './next-stop.utils';

const KEY =
  'ht-navkey cursor-pointer px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';
const FIELD =
  'w-28 rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';
const FORM_ID = 'figures-form';

/**
 * Our figures as entered and as measured, with the fuel detail (Docs/Specs/pit-plan-next-stop.md). The entered ones are
 * edited in a drawer, so no fields sit on the panel during the race.
 */
export function FiguresSection({
  strategy,
  editing,
}: {
  strategy: ReadonlySignal<StrategySnapshot | null>;
  editing: Signal<boolean>;
}) {
  const fuel = useFuelSettings();
  const sessionKey = useComputed(() => strategy.value?.sessionKey ?? null);
  // The setting belongs to the session's car and track: read it again when the session changes.
  useSignalEffect(() => {
    void sessionKey.value;
    void fuel.reload();
  });
  const rows = useStableComputed(() => nextStopView(strategy.value)?.figures ?? []);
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
  const prompt = useComputed(() => strategy.value?.fuel.source === 'none');

  return (
    <section aria-label="Figures" class="mt-4 border-t border-border-lo pt-4">
      <div class="flex items-center justify-between gap-2">
        <h3 class="ht-plate-title">Figures</h3>
        <button
          type="button"
          class={KEY}
          onClick={() => {
            editing.value = true;
          }}
        >
          Edit
        </button>
      </div>
      {rows.value.length > 0 && (
        <table class="mt-2 w-full border-collapse text-sm tabular-nums">
          <thead class="text-xs text-text-muted">
            <tr>
              <th class="text-left font-normal" />
              <th class="text-left font-normal">Yours</th>
              <th class="text-left font-normal">Seen</th>
            </tr>
          </thead>
          <tbody>
            {rows.value.map((r) => (
              <tr key={r.label} class={cn(r.differs && 'text-warning-500')}>
                <th scope="row" class="py-0.5 text-left font-normal">
                  {r.label}
                  {r.differs && <span class="sr-only"> (yours and seen differ)</span>}
                </th>
                <td class={cn(r.inUse === 'yours' && 'font-bold')}>{r.yours}</td>
                <td class={cn(r.inUse === 'seen' && 'font-bold')}>{r.seen}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {hasDetail.value && <p class="mt-2 mb-0 text-sm tabular-nums">{detail}</p>}
      {hasConfidence.value && <p class="mt-1 mb-0 text-xs text-text-muted">{confidence}</p>}
      {prompt.value && (
        <p class="mt-2 mb-0 text-sm text-warning-500">
          Set fuel per lap to plan without in-car data
        </p>
      )}
      {editing.value && <FiguresDrawer strategy={strategy} fuel={fuel} editing={editing} />}
    </section>
  );
}

/** Litres from a field: empty is null (not set); anything else must be a number above 0. */
function litres(form: HTMLFormElement, name: string): number | null | 'invalid' {
  const text = textOf(form, name);
  if (text === '') return null;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) && value > 0 ? value : 'invalid';
}

function textOf(form: HTMLFormElement, name: string): string {
  const field = form.elements.namedItem(name);
  return field instanceof HTMLInputElement ? field.value.trim() : '';
}

function FiguresDrawer({
  strategy,
  fuel,
  editing,
}: {
  strategy: ReadonlySignal<StrategySnapshot | null>;
  fuel: FuelSettingsState;
  editing: Signal<boolean>;
}) {
  const invalid = useSignal(false);
  const perLapField = useRef<HTMLInputElement>(null);
  const measured = useComputed(() => {
    const f = strategy.value?.fuel;
    return f?.perLapSource === 'measured' && f.perLapAverage !== null ? f.perLapAverage : null;
  });
  const tank = useComputed(() => {
    const litresHeld = strategy.value?.fuel.tankCapacity ?? null;
    return litresHeld === null ? 'not known' : `${Math.round(litresHeld * 10) / 10} L from iRacing`;
  });
  const close = () => {
    editing.value = false;
  };
  const save = async (values: FuelSettings) => {
    if (await fuel.save(values)) close();
  };
  const submit = (form: HTMLFormElement) => {
    const fuelPerLap = litres(form, 'fuel-per-lap');
    const stopFill = litres(form, 'stop-fill');
    const lap = parseLapTime(textOf(form, 'lap-time'));
    if (fuelPerLap === 'invalid' || stopFill === 'invalid' || lap === undefined) {
      invalid.value = true;
      return;
    }
    invalid.value = false;
    void save({ fuelPerLap, stopFill, lapTime: lap === null ? null : lap / 1000 });
  };

  const settings = fuel.settings.value;
  return (
    <Drawer
      title="Figures"
      onClose={close}
      footer={
        <>
          <button
            type="button"
            class={KEY}
            disabled={fuel.saving.value}
            onClick={() => void save({ fuelPerLap: null, stopFill: null, lapTime: null })}
          >
            Clear
          </button>
          <button type="button" class={KEY} onClick={close}>
            Cancel
          </button>
          <button type="submit" form={FORM_ID} class={KEY} disabled={fuel.saving.value}>
            Save
          </button>
        </>
      }
    >
      <p class="mt-0 mb-3 text-xs text-text-muted">
        {settings
          ? `${settings.carName} · ${settings.trackName}. Shared with everyone on this server.`
          : 'Kept per car and track, and shared with everyone on this server.'}
      </p>
      <form
        id={FORM_ID}
        key={`${settings?.fuelPerLap}/${settings?.stopFill}/${settings?.lapTime}`}
        aria-label="Fuel settings"
        class="flex flex-col gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          submit(e.currentTarget);
        }}
      >
        <label class="flex flex-wrap items-center justify-between gap-2">
          Fuel per lap (L)
          <input
            ref={perLapField}
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            name="fuel-per-lap"
            defaultValue={settings?.fuelPerLap?.toString() ?? ''}
            class={FIELD}
          />
        </label>
        {measured.value !== null && (
          <button
            type="button"
            class={cn(KEY, 'self-end')}
            onClick={() => {
              if (perLapField.current) perLapField.current.value = measured.peek()!.toFixed(2);
            }}
          >
            Use measured ({measured.value.toFixed(2)})
          </button>
        )}
        <label class="flex flex-wrap items-center justify-between gap-2">
          Lap time (m:ss.s)
          <input
            type="text"
            name="lap-time"
            inputMode="decimal"
            defaultValue={lapTimeText(
              settings?.lapTime === undefined || settings.lapTime === null
                ? null
                : settings.lapTime * 1000,
            )}
            class={FIELD}
          />
        </label>
        <label class="flex flex-wrap items-center justify-between gap-2">
          A stop leaves (L)
          <input
            type="number"
            min="0"
            step="0.1"
            inputMode="decimal"
            name="stop-fill"
            placeholder="Full tank"
            defaultValue={settings?.stopFill?.toString() ?? ''}
            class={FIELD}
          />
        </label>
        <p class="m-0 flex justify-between gap-2">
          <span>Tank</span>
          <span class="text-text-muted">{tank}</span>
        </p>
      </form>
      {invalid.value && (
        <p class="mt-2 mb-0 text-xs text-danger-500">
          Enter values above 0, or leave a field empty
        </p>
      )}
      {fuel.error.value && <p class="mt-2 mb-0 text-xs text-danger-500">{fuel.error}</p>}
    </Drawer>
  );
}
