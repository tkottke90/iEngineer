import {
  raceHours,
  SCHEDULE_LIMITS as L,
  type Availability,
  type DrivingPreferences,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { useComputed, useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { Drawer } from '@/components/drawer';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { HourGrid } from './availability-grid';
import { DrivingForm } from './my-preferences';
import { browserZone, withinRace } from './schedule.utils';
import { Stepper } from './setup-fields';

// The drawer that edits the caller's own settings (Docs/Specs/schedule-my-settings.md §3): a draft of availability,
// alert lead time and driving preferences, sent with one PATCH /me on Save. Closing with changes asks first.

interface Draft {
  availability: Availability;
  preferences: DrivingPreferences;
  alertLeadMin: number;
}

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

export function MySettingsDrawer({
  setup,
  d,
  onDone,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  onDone: () => void;
}) {
  const me = d.members.find((m) => m.userId === d.you)!;
  const hours = raceHours(d);
  const initial = useSignal<Draft>({
    availability: withinRace(me.availability, hours),
    preferences: {
      preferredHours: me.preferredHours,
      timeZone: me.timeZone,
      targetStints: me.targetStints,
    },
    alertLeadMin: me.alertLeadMin,
  });
  const draft = useSignal<Draft>(initial.peek());
  const dirty = useComputed(() => !sameDraft(draft.value, initial.value));
  const saving = useSignal(false);
  const error = useSignal<string | null>(null);
  const discarding = useSignal(false);

  const edit = (change: Partial<Draft>) => (draft.value = { ...draft.value, ...change });
  const requestClose = () => {
    if (saving.value) return;
    if (dirty.value) discarding.value = true;
    else onDone();
  };
  const save = async () => {
    saving.value = true;
    error.value = null;
    const { availability, preferences, alertLeadMin } = draft.value;
    const outcome = await setup.saveMine({
      // Without a race window the server refuses availability, so it is left out.
      ...(hours.length > 0 ? { availability } : {}),
      preferences: { ...preferences, timeZone: browserZone() },
      alertLeadMin,
    });
    saving.value = false;
    if (outcome.ok) onDone();
    else error.value = outcome.message;
  };

  return (
    <Drawer
      title="My availability & preferences"
      onClose={requestClose}
      footer={
        <>
          {error.value && (
            <p role="alert" class="m-0 w-full text-sm text-danger-500">
              {error.value}
            </p>
          )}
          <button type="button" class={KEY} disabled={saving.value} onClick={requestClose}>
            Cancel
          </button>
          <button type="button" class={KEY} disabled={saving.value} onClick={() => void save()}>
            {saving.value ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-2">
          <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
            Hours (local time)
          </span>
          {hours.length === 0 ? (
            <p class="m-0 text-sm text-text-muted">
              The owner has to set the start time and duration before you can mark your hours.
            </p>
          ) : (
            <>
              <HourGrid
                hours={hours}
                value={draft.value.availability}
                disabled={saving.value}
                onChange={(availability) => edit({ availability })}
              />
              <p class="m-0 text-xs text-text-muted">
                Tap an hour: open, then rather not, then can’t.
              </p>
            </>
          )}
        </div>
        <Stepper
          key={draft.value.alertLeadMin}
          label="Alert lead time"
          value={draft.value.alertLeadMin}
          step={5}
          min={L.alertLeadMin.min}
          max={L.alertLeadMin.max}
          unit="min"
          delayMs={0}
          disabled={saving.value}
          note="How long before your turn the alert comes."
          onCommit={(alertLeadMin) => alertLeadMin !== null && edit({ alertLeadMin })}
        />
        <DrivingForm
          value={draft.value.preferences}
          disabled={saving.value}
          stepperDelayMs={0}
          onChange={(preferences) => edit({ preferences })}
        />
      </div>
      {discarding.value && (
        <ConfirmDialog
          title="Discard your changes?"
          confirmLabel="Discard"
          pendingLabel="Discarding…"
          cancelLabel="Keep editing"
          onClose={() => (discarding.value = false)}
          onConfirm={async () => {
            discarding.value = false;
            onDone();
            return { ok: true, value: undefined };
          }}
        >
          Your changes to your availability and preferences have not been saved.
        </ConfirmDialog>
      )}
    </Drawer>
  );
}
