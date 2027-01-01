import {
  SCHEDULE_LIMITS as L,
  slotsOf,
  type ScheduleDetail,
  type SchedulePosition,
  type ScheduleSettings,
  type ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import { useComputed, useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { Drawer } from '@/components/drawer';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { AlertChannel } from './alert-channel';
import {
  changedFields,
  clearsText,
  durationText,
  settingsOf,
  slotsLost,
  thresholdPercent,
} from './schedule.utils';
import { LapTimeField, StartField, Stepper, Switch, TextField } from './setup-fields';

// The drawer that edits a schedule's setup and rules (Docs/Specs/schedule-setup-drawer.md §2): a draft of the
// settings, sent as one PATCH of the changed fields on Save. Closing with changes asks first.

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The three rules that take a value, each with its sentence for the summary (RL4: the description goes with it). */
export const RULES = [
  {
    key: 'maxStintsInRow',
    rule: 'maxStintsInRow',
    label: 'Max stints in a row',
    offLabel: 'Unlimited',
    unit: '',
    scale: 1,
    step: 1,
    min: L.maxStintsInRow.min,
    max: L.maxStintsInRow.max,
    description: 'No driver drives more than this many stints back to back.',
    on: (v: number) => (
      <>
        No driver drives more than <strong>{plural(v, 'stint')}</strong> back to back.
      </>
    ),
    off: 'Drivers may drive any number of stints back to back.',
  },
  {
    key: 'minRestMin',
    rule: 'minRest',
    label: 'Min rest between turns',
    offLabel: 'None',
    unit: 'h',
    scale: 60,
    step: 0.5,
    min: 0.5,
    max: L.minRestMin.max / 60,
    description: 'Each driver rests at least this long between the end of one turn and the next.',
    on: (v: number) => (
      <>
        Each driver rests at least <strong>{durationText(v)}</strong> between turns.
      </>
    ),
    off: 'No minimum rest between turns.',
  },
  {
    key: 'minStints',
    rule: 'minStints',
    label: 'Min stints per driver',
    offLabel: 'None',
    unit: '',
    scale: 1,
    step: 1,
    min: L.minStints.min,
    max: L.minStints.max,
    description: 'Every driver drives at least this many stints.',
    on: (v: number) => (
      <>
        Every driver drives at least <strong>{plural(v, 'stint')}</strong>.
      </>
    ),
    off: 'No minimum stints per driver.',
  },
] as const;

export const SPOTTER_RULE = 'A slot’s spotter is never its driver.';

const HEADING = 'text-xs font-bold tracking-widest text-text-muted uppercase';

export function SetupDrawer({
  setup,
  d,
  onDone,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  onDone: () => void;
}) {
  const initial = useSignal<ScheduleSettings>(settingsOf(d));
  const draft = useSignal<ScheduleSettings>(initial.peek());
  const dirty = useComputed(
    () => Object.keys(changedFields(initial.value, draft.value)).length > 0,
  );
  const saving = useSignal(false);
  const error = useSignal<string | null>(null);
  const discarding = useSignal(false);
  // The positions a shorter race would clear, asked about before saving (schedule-core.md §4).
  const shrinking = useSignal<{ patch: ScheduleSettingsPatch; lost: SchedulePosition[] } | null>(
    null,
  );

  const edit = (change: ScheduleSettingsPatch) => (draft.value = { ...draft.value, ...change });
  const requestClose = () => {
    if (saving.value) return;
    if (dirty.value) discarding.value = true;
    else onDone();
  };
  const send = async (patch: ScheduleSettingsPatch) => {
    saving.value = true;
    error.value = null;
    const outcome = await setup.save(patch);
    saving.value = false;
    if (outcome.ok) onDone();
    else error.value = outcome.message;
    return outcome;
  };
  const save = async () => {
    const patch = changedFields(initial.value, draft.value);
    if (Object.keys(patch).length === 0) return onDone();
    const lost = slotsLost(d, patch, setup.positions.value);
    if (lost.length > 0) shrinking.value = { patch, lost };
    else await send(patch);
  };

  const v = draft.value;
  const off = saving.value;
  const slots = slotsOf(v).length;
  const percent = thresholdPercent(v.offPlanMin, v.stintMin);

  return (
    <Drawer
      title="Setup"
      onClose={requestClose}
      footer={
        <>
          {error.value && (
            <p role="alert" class="m-0 w-full text-sm text-danger-500">
              {error.value}
            </p>
          )}
          <button type="button" class={KEY} disabled={off} onClick={requestClose}>
            Cancel
          </button>
          <button type="button" class={KEY} disabled={off} onClick={() => void save()}>
            {off ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div class="flex flex-col gap-4">
        <TextField
          label="Schedule name"
          value={v.name}
          maxLength={L.nameLength}
          disabled={off}
          onCommit={(name) => name !== null && edit({ name })}
        />
        <TextField
          label="Event"
          value={v.event}
          maxLength={L.eventLength}
          nullable
          disabled={off}
          onCommit={(event) => edit({ event })}
        />
        <StartField value={v.startsAt} disabled={off} onCommit={(startsAt) => edit({ startsAt })} />
        <Stepper
          key={`durationMin:${v.durationMin}`}
          label="Duration"
          value={v.durationMin}
          scale={60}
          step={0.5}
          min={L.durationMin.min / 60}
          max={L.durationMin.max / 60}
          unit="h"
          delayMs={0}
          disabled={off}
          onCommit={(durationMin) => edit({ durationMin })}
        />
        <Stepper
          key={`stintMin:${v.stintMin}`}
          label="Stint length"
          value={v.stintMin}
          step={5}
          min={L.stintMin.min}
          max={L.stintMin.max}
          unit="min"
          delayMs={0}
          disabled={off}
          note={slots > 0 ? `${slots} stints cover the race.` : undefined}
          onCommit={(stintMin) => edit({ stintMin })}
        />
        <LapTimeField
          value={v.lapTimeMs}
          disabled={off}
          onCommit={(lapTimeMs) => edit({ lapTimeMs })}
        />
        <Stepper
          key={`offPlanMin:${v.offPlanMin}`}
          label="Off-plan threshold"
          value={v.offPlanMin}
          step={5}
          min={L.offPlanMin.min}
          max={L.offPlanMin.max}
          unit="min"
          delayMs={0}
          disabled={off}
          note={
            percent === null
              ? 'The schedule goes off plan when the forecast is this far from the plan.'
              : `The schedule goes off plan when the forecast is ${v.offPlanMin} min from the plan. That is ${percent}% of a ${v.stintMin} min stint.`
          }
          onCommit={(offPlanMin) => offPlanMin !== null && edit({ offPlanMin })}
        />
        <Stepper
          key={`repairThresholdS:${v.repairThresholdS}`}
          label="Repair threshold"
          value={v.repairThresholdS}
          scale={60}
          step={0.5}
          min={L.repairThresholdS.min / 60}
          max={L.repairThresholdS.max / 60}
          unit="min"
          delayMs={0}
          disabled={off}
          note="A stop longer than this counts as a repair. Shorter stops are pit stops."
          onCommit={(repairThresholdS) => repairThresholdS !== null && edit({ repairThresholdS })}
        />
        <Switch
          label="Repair alerts"
          checked={v.repairAlerts}
          disabled={off}
          note="Not sent yet: repair alerts are still to come."
          onCommit={(repairAlerts) => edit({ repairAlerts })}
        />
        {d.can.editSetup && <AlertChannel setup={setup} />}
        <h3 class={`m-0 ${HEADING}`}>Rules</h3>
        <p class="m-0 text-xs text-text-muted">
          A fixed set. Breaking a rule shows a warning and never blocks a signup.
        </p>
        {RULES.map((rule) => (
          <Stepper
            key={`${rule.key}:${String(v[rule.key])}`}
            label={rule.label}
            value={v[rule.key]}
            scale={rule.scale}
            step={rule.step}
            min={rule.min}
            max={rule.max}
            unit={rule.unit}
            offLabel={rule.offLabel}
            delayMs={0}
            disabled={off}
            note={rule.description}
            onCommit={(value) => edit({ [rule.key]: value })}
          />
        ))}
        <div class="flex flex-col gap-1">
          <span class={HEADING}>Spotter is not the driver</span>
          <p class="m-0 text-xs text-text-muted">Always on. {SPOTTER_RULE}</p>
        </div>
      </div>
      {shrinking.value && (
        <ConfirmDialog
          title="Clear names on removed slots?"
          confirmLabel="Clear them"
          pendingLabel="Saving…"
          onClose={() => (shrinking.value = null)}
          onConfirm={async () => {
            const outcome = await send(shrinking.value!.patch);
            if (outcome.ok) shrinking.value = null;
            return outcome;
          }}
        >
          {`${clearsText(shrinking.value.lost)} The race gets fewer slots, so those names go.`}
        </ConfirmDialog>
      )}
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
          Your changes to the setup and rules have not been saved.
        </ConfirmDialog>
      )}
    </Drawer>
  );
}
