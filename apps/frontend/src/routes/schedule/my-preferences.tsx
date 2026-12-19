import {
  SCHEDULE_LIMITS as L,
  type DrivingPreferences,
  type PlanCheck,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { Panel } from './setup-panels';
import { Stepper } from './setup-fields';
import { unmetText } from './schedule.utils';
import { useDebouncedSave } from './use-debounced-save';

// The caller's driving preferences (PF2): preferred hours of the day in their own time zone, and a target number of
// stints. The same fields edit the saved set on the Driving preferences tab (PF6) and the copy in one schedule (PF7).

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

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
 * Preferred hours and target stints, saved whole with the browser's time zone: hour taps once they stop (500 ms), the
 * stepper as it does elsewhere.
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
  const zone = browserZone();
  const hours = useSignal(value.preferredHours);
  const target = useSignal(value.targetStints);
  const whole = (): DrivingPreferences => ({
    preferredHours: hours.value,
    timeZone: zone,
    targetStints: target.value,
  });
  const { schedule } = useDebouncedSave(onSave);

  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
          Preferred hours
        </span>
        <HourStrip
          hours={hours.value}
          disabled={disabled}
          onToggle={(h) => {
            const next = hours.value.includes(h)
              ? hours.value.filter((x) => x !== h)
              : [...hours.value, h].sort((a, b) => a - b);
            hours.value = next;
            schedule(whole());
          }}
        />
        <p class="m-0 text-xs text-text-muted">In your time zone, {zone}.</p>
      </div>
      <Stepper
        label="Target stints"
        value={value.targetStints}
        step={1}
        min={L.targetStints.min}
        max={L.targetStints.max}
        unit=""
        offLabel="None"
        disabled={disabled}
        note="How many stints you would like to drive in the race."
        onCommit={(n) => {
          target.value = n;
          onSave(whole());
        }}
      />
    </div>
  );
}

/** "My preferences" on the schedule page: this schedule's copy, and what the plan misses of it (PF4). */
export function MyPreferences({
  setup,
  d,
  check,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  check: PlanCheck;
}) {
  const me = d.members.find((m) => m.userId === d.you);
  const error = useSignal<string | null>(null);
  // A refused save puts the fields back to the saved copy.
  const refused = useSignal(0);
  if (!me) return null;
  const missed = unmetText(check.unmet.find((u) => u.userId === d.you));
  const saved: DrivingPreferences = {
    preferredHours: me.preferredHours,
    timeZone: me.timeZone,
    targetStints: me.targetStints,
  };
  return (
    <Panel title="My preferences">
      <DrivingFields
        key={`${JSON.stringify(saved)}:${refused.value}`}
        value={saved}
        disabled={!d.can.editOwn}
        onSave={async (preferences) => {
          const outcome = await setup.saveMine({ preferences });
          error.value = outcome.ok ? null : outcome.message;
          if (!outcome.ok) refused.value++;
        }}
      />
      {error.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error.value}
        </p>
      )}
      {missed.length > 0 && (
        <ul aria-label="Preferences the plan misses" class="m-0 list-none p-0 text-xs">
          {missed.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <p class="m-0 text-xs text-text-muted">
        {me.preferencesSet
          ? 'Preferences never block anything; the plan just shows what it misses.'
          : 'Not set yet. Joining copied your saved preferences, if you had any.'}
      </p>
    </Panel>
  );
}
