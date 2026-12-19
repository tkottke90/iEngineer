import {
  raceHours,
  SCHEDULE_LIMITS as L,
  type Availability,
  type AvailabilityLevel,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { Panel } from './setup-panels';
import { Stepper } from './setup-fields';
import { hourLabel } from './schedule.utils';
import { useDebouncedSave } from './use-debounced-save';

// "My availability" (Docs/Specs/schedule-signup.md §4; R3–R5, SU10): every hour the race touches, in the viewer's
// local time. A tap cycles open → rather not → can't; the whole map saves 500 ms after the last tap. The alert lead
// time is set here too (R5).

type Level = AvailabilityLevel | 'open';
const NEXT: Record<Level, Level> = { open: 'soft', soft: 'hard', hard: 'open' };
const LEVEL_LABELS: Record<Level, string> = { open: 'Open', soft: 'Rather not', hard: 'Can’t' };
const LEVEL_CLASSES: Record<Level, string> = {
  open: 'border-border',
  soft: 'border-warning-500 text-warning-500',
  hard: 'border-danger-500 text-danger-500 font-bold',
};

/** The map as saved: only hours of the current race window, since the server refuses the rest. */
const withinRace = (availability: Availability, hours: readonly string[]): Availability =>
  Object.fromEntries(hours.flatMap((h) => (availability[h] ? [[h, availability[h]]] : [])));

export function AvailabilityGrid({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const me = d.members.find((m) => m.userId === d.you);
  if (!me) return null;
  const hours = raceHours(d);
  const disabled = !d.can.editOwn;

  return (
    <Panel title="My availability">
      {hours.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">
          The owner has to set the start time and duration before you can mark your hours.
        </p>
      ) : (
        <Hours
          key={JSON.stringify(me.availability)}
          setup={setup}
          saved={me.availability}
          set={me.availabilitySet}
          hours={hours}
          disabled={disabled}
        />
      )}
      <Stepper
        key={me.alertLeadMin}
        label="Alert lead time"
        value={me.alertLeadMin}
        step={5}
        min={L.alertLeadMin.min}
        max={L.alertLeadMin.max}
        unit="min"
        disabled={disabled}
        note="How long before your turn the alert comes."
        onCommit={(alertLeadMin) => alertLeadMin !== null && void setup.saveMine({ alertLeadMin })}
      />
    </Panel>
  );
}

function Hours({
  setup,
  saved,
  set,
  hours,
  disabled,
}: {
  setup: ScheduleSetup;
  saved: Availability;
  set: boolean;
  hours: string[];
  disabled: boolean;
}) {
  const draft = useSignal(saved);
  const error = useSignal<string | null>(null);
  const save = async (availability: Availability) => {
    const outcome = await setup.saveMine({ availability: withinRace(availability, hours) });
    error.value = outcome.ok ? null : outcome.message;
    if (!outcome.ok) draft.value = saved;
  };
  const { schedule, flush } = useDebouncedSave(save);

  return (
    <div class="flex flex-col gap-2">
      <div role="group" aria-label="Hours" class="grid grid-cols-3 gap-1 sm:grid-cols-4">
        {hours.map((h) => {
          // A missing hour is open.
          const level: Level = (draft.value[h] as AvailabilityLevel | undefined) ?? 'open';
          return (
            <button
              key={h}
              type="button"
              data-level={level}
              aria-label={`${hourLabel(h)}: ${LEVEL_LABELS[level]}`}
              disabled={disabled}
              class={`flex min-h-10 flex-col items-center justify-center rounded-theme border px-1 text-xs md:min-h-9 ${LEVEL_CLASSES[level]}`}
              onClick={() => {
                const next = NEXT[level];
                const rest = { ...draft.value };
                delete rest[h];
                draft.value = next === 'open' ? rest : { ...rest, [h]: next };
                schedule(draft.value);
              }}
            >
              <span>{hourLabel(h)}</span>
              {level !== 'open' && <span>{LEVEL_LABELS[level]}</span>}
            </button>
          );
        })}
      </div>
      {error.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error.value}
        </p>
      )}
      {set ? (
        <p class="m-0 text-xs text-text-muted">
          Tap an hour: open, then rather not, then can’t. It saves as you go.
        </p>
      ) : (
        <div class="flex flex-wrap items-center gap-2">
          <p class="m-0 flex-1 text-xs text-text-muted">
            Not set yet. Mark the hours you can’t or would rather not drive or spot.
          </p>
          {!disabled && (
            <button
              type="button"
              class={KEY}
              onClick={() => {
                schedule(draft.value);
                flush();
              }}
            >
              Save as shown
            </button>
          )}
        </div>
      )}
    </div>
  );
}
