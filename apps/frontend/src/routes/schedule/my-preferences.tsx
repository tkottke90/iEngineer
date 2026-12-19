import { SCHEDULE_LIMITS as L, type DrivingPreferences } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { browserZone } from './schedule.utils';
import { Stepper } from './setup-fields';
import { useDebouncedSave } from './use-debounced-save';

// Driving preferences' fields (PF2): preferred hours of the day in the member's own time zone, and a target number of
// stints. The same form edits the saved set on the Driving preferences tab (PF6), saved as you go, and one schedule's
// copy in the settings drawer (PF7), saved with the drawer's Save.

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** 24 toggles, one per local hour of the day. */
export function HourStrip({
  hours,
  disabled,
  onToggle,
}: {
  hours: readonly number[];
  disabled: boolean;
  onToggle: (hour: number) => void;
}) {
  const picked = new Set(hours);
  return (
    <div role="group" aria-label="Preferred hours" class="grid grid-cols-6 gap-1 sm:grid-cols-12">
      {HOURS.map((h) => (
        <button
          key={h}
          type="button"
          aria-pressed={picked.has(h)}
          aria-label={`${String(h).padStart(2, '0')}:00`}
          disabled={disabled}
          class={`min-h-10 rounded-theme border text-xs md:min-h-7 ${
            picked.has(h) ? 'border-brand-500 bg-brand-500/15 font-bold' : 'border-border'
          }`}
          onClick={() => onToggle(h)}
        >
          {String(h).padStart(2, '0')}
        </button>
      ))}
    </div>
  );
}

/**
 * Preferred hours and target stints, with the browser's time zone, controlled (Docs/Specs/schedule-my-settings.md §4).
 * `onChange` is told the whole set; `now` marks a stepper change, which the Driving tab saves at once rather than after
 * the hour taps stop.
 */
export function DrivingForm({
  value,
  onChange,
  disabled = false,
  stepperDelayMs,
}: {
  value: DrivingPreferences;
  onChange: (next: DrivingPreferences, now: boolean) => void;
  disabled?: boolean;
  stepperDelayMs?: number;
}) {
  const zone = browserZone();
  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
          Preferred hours
        </span>
        <HourStrip
          hours={value.preferredHours}
          disabled={disabled}
          onToggle={(h) => {
            const hours = value.preferredHours.includes(h)
              ? value.preferredHours.filter((x) => x !== h)
              : [...value.preferredHours, h].sort((a, b) => a - b);
            onChange({ ...value, preferredHours: hours, timeZone: zone }, false);
          }}
        />
        <p class="m-0 text-xs text-text-muted">In your time zone, {zone}.</p>
      </div>
      <Stepper
        key={value.targetStints}
        label="Target stints"
        value={value.targetStints}
        step={1}
        min={L.targetStints.min}
        max={L.targetStints.max}
        unit=""
        offLabel="None"
        disabled={disabled}
        delayMs={stepperDelayMs}
        note="How many stints you would like to drive in the race."
        onCommit={(n) => onChange({ ...value, targetStints: n, timeZone: zone }, true)}
      />
    </div>
  );
}

/**
 * The Driving tab's form (`/preferences/driving`): `DrivingForm`, saved whole as you go: hour taps once they stop
 * (500 ms), the stepper at once.
 */
export function DrivingFields({
  value,
  disabled,
  onSave,
}: {
  value: DrivingPreferences;
  disabled: boolean;
  onSave: (preferences: DrivingPreferences) => void;
}) {
  const draft = useSignal(value);
  const { schedule } = useDebouncedSave(onSave);
  return (
    <DrivingForm
      value={draft.value}
      disabled={disabled}
      onChange={(next, now) => {
        draft.value = next;
        if (now) onSave(next);
        else schedule(next);
      }}
    />
  );
}
