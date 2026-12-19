import {
  SCHEDULE_LIMITS as L,
  slotsOf,
  type PlanRule,
  type PlanWarning,
  type ScheduleDetail,
  type SchedulePosition,
  type ScheduleSettingKey,
  type ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, DANGER_KEY } from '@/components/dialog';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { updatedLabel } from '@/routes/stream-control/overlays.utils';
import { copyText } from '@/utilities/clipboard';
import {
  changeText,
  clearsText,
  ruleAnchor,
  schedulePath,
  thresholdPercent,
} from './schedule.utils';
import { LapTimeField, StartField, Stepper, Switch, TextField } from './setup-fields';

// The schedule page's panels for its setup, roster, sharing, rules, history and owner actions
// (Docs/Specs/schedule-core.md §3, Setup; schedule-signup.md §4 for each rule's breaking slots).

const PANEL = 'ht-plate flex flex-col gap-3 p-4';

export function Panel({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section aria-label={title} class={PANEL}>
      <h2 class="ht-plate-title m-0">{title}</h2>
      {children}
    </section>
  );
}

export function SetupPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const disabled = !setup.editable.value;
  const errors = setup.fieldErrors.value;
  const failures = setup.failures.value;
  const save = (patch: ScheduleSettingsPatch) => void setup.save(patch);
  // A duration or stint length that leaves fewer slots clears the names on them, so it asks first (spec §4).
  const shrinking = useSignal<{
    patch: ScheduleSettingsPatch;
    field: ScheduleSettingKey;
    lost: SchedulePosition[];
  } | null>(null);
  const saveSlots = (field: 'durationMin' | 'stintMin', value: number | null) => {
    const patch = { [field]: value };
    const remaining = slotsOf({ ...d, ...patch }).length;
    const lost = setup.positions.value.filter((p) => p.slotNo > remaining);
    if (lost.length === 0) save(patch);
    else shrinking.value = { patch, field, lost };
  };
  // Each field resets when its saved value changes or its own save fails, never when another field saves.
  const key = (field: ScheduleSettingKey) => `${String(d[field])}:${failures[field] ?? 0}`;
  const slots = slotsOf(d).length;
  const percent = thresholdPercent(d.offPlanMin, d.stintMin);

  return (
    <Panel title="Setup">
      <TextField
        key={key('event')}
        label="Event"
        value={d.event}
        maxLength={L.eventLength}
        nullable
        disabled={disabled}
        error={errors.event}
        onCommit={(event) => save({ event })}
      />
      <StartField
        key={key('startsAt')}
        value={d.startsAt}
        disabled={disabled}
        error={errors.startsAt}
        onCommit={(startsAt) => save({ startsAt })}
      />
      <Stepper
        key={key('durationMin')}
        label="Duration"
        value={d.durationMin}
        scale={60}
        step={0.5}
        min={L.durationMin.min / 60}
        max={L.durationMin.max / 60}
        unit="h"
        disabled={disabled}
        error={errors.durationMin}
        onCommit={(durationMin) => saveSlots('durationMin', durationMin)}
      />
      <Stepper
        key={key('stintMin')}
        label="Stint length"
        value={d.stintMin}
        step={5}
        min={L.stintMin.min}
        max={L.stintMin.max}
        unit="min"
        disabled={disabled}
        error={errors.stintMin}
        note={slots > 0 ? `${slots} stints cover the race.` : undefined}
        onCommit={(stintMin) => saveSlots('stintMin', stintMin)}
      />
      <LapTimeField
        key={key('lapTimeMs')}
        value={d.lapTimeMs}
        disabled={disabled}
        error={errors.lapTimeMs}
        onCommit={(lapTimeMs) => save({ lapTimeMs })}
      />
      <Stepper
        key={key('offPlanMin')}
        label="Off-plan threshold"
        value={d.offPlanMin}
        step={5}
        min={L.offPlanMin.min}
        max={L.offPlanMin.max}
        unit="min"
        disabled={disabled}
        error={errors.offPlanMin}
        note={
          percent === null
            ? 'The schedule goes off plan when the forecast is this far from the plan.'
            : `The schedule goes off plan when the forecast is ${d.offPlanMin} min from the plan. That is ${percent}% of a ${d.stintMin} min stint.`
        }
        onCommit={(offPlanMin) => offPlanMin !== null && save({ offPlanMin })}
      />
      <Stepper
        key={key('repairThresholdS')}
        label="Repair threshold"
        value={d.repairThresholdS}
        scale={60}
        step={0.5}
        min={L.repairThresholdS.min / 60}
        max={L.repairThresholdS.max / 60}
        unit="min"
        disabled={disabled}
        error={errors.repairThresholdS}
        note="A stop longer than this counts as a repair. Shorter stops are pit stops."
        onCommit={(repairThresholdS) => repairThresholdS !== null && save({ repairThresholdS })}
      />
      <Switch
        key={key('repairAlerts')}
        label="Repair alerts"
        checked={d.repairAlerts}
        disabled={disabled}
        error={errors.repairAlerts}
        note="Discord alerts when a repair starts and ends."
        onCommit={(repairAlerts) => save({ repairAlerts })}
      />
      {shrinking.value && (
        <ConfirmDialog
          title="Clear names on removed slots?"
          confirmLabel="Clear them"
          pendingLabel="Saving…"
          onClose={() => {
            setup.resetField(shrinking.value!.field);
            shrinking.value = null;
          }}
          onConfirm={async () => {
            const outcome = await setup.save(shrinking.value!.patch);
            if (outcome.ok) shrinking.value = null;
            return outcome;
          }}
        >
          {`${clearsText(shrinking.value.lost)} The race gets fewer slots, so those names go.`}
        </ConfirmDialog>
      )}
    </Panel>
  );
}

export function RosterPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const removing = useSignal<ScheduleDetail['members'][number] | null>(null);
  const held = (userId: number) => setup.positions.value.filter((p) => p.userId === userId).length;
  return (
    <Panel title="Roster">
      <ul aria-label="Roster" class="m-0 flex list-none flex-col gap-2 p-0">
        {d.members.map((m) => (
          <li key={m.userId} class="flex items-center gap-2 text-sm">
            <span class="h-3 w-3 shrink-0 rounded-full" style={{ background: m.colour }} />
            <span class="flex-1">
              {m.name}
              {m.owner && <span class="ml-2 text-xs text-text-muted">Owner</span>}
            </span>
            {d.can.removeMember && !m.owner && (
              <button
                type="button"
                class={KEY}
                aria-label={`Remove ${m.name}`}
                onClick={() => (removing.value = m)}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <p class="m-0 text-xs text-text-muted">
        Drivers join by opening the team link. A removed driver can rejoin with it.
      </p>
      {removing.value && (
        <ConfirmDialog
          title={`Remove ${removing.value.name}?`}
          confirmLabel="Remove"
          pendingLabel="Removing…"
          onClose={() => (removing.value = null)}
          onConfirm={async () => {
            const outcome = await setup.removeMember(removing.value!.userId);
            if (outcome.ok) removing.value = null;
            return outcome;
          }}
        >
          {removalText(removing.value.name, held(removing.value.userId))}
        </ConfirmDialog>
      )}
    </Panel>
  );
}

/** What removing a driver takes with it (spec §4). */
function removalText(name: string, positions: number): string {
  const clears =
    positions === 0
      ? `${name} holds no positions.`
      : `This clears the ${positions} ${positions === 1 ? 'position' : 'positions'} ${name} holds.`;
  return `${clears} Their availability and preferences for this schedule go too. They can rejoin with the link.`;
}

export function SharePanel({ d }: { d: ScheduleDetail }) {
  const copied = useSignal<boolean | null>(null);
  const link = `${location.origin}${d.invitePath}`;
  return (
    <Panel title="Share with the team">
      <p class="m-0 text-sm break-all">{link}</p>
      <button
        type="button"
        class={KEY}
        onClick={async () => {
          copied.value = await copyText(link);
          setTimeout(() => (copied.value = null), 2000);
        }}
      >
        {copied.value === true ? 'Copied' : copied.value === false ? 'Copy failed' : 'Copy link'}
      </button>
      <p class="m-0 text-xs text-text-muted">
        Anyone signed in who opens this link joins the schedule.
      </p>
    </Panel>
  );
}

const RULES = [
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
  },
] as const;

/**
 * What currently breaks a rule (RL7): its slots, the caller's in bold, or for minimum stints the drivers short of it.
 */
function Breaks({ d, warnings }: { d: ScheduleDetail; warnings: readonly PlanWarning[] }) {
  if (warnings.length === 0) {
    return <p class="m-0 text-xs text-text-muted">Nothing in the plan breaks it.</p>;
  }
  const slots = [...new Set(warnings.flatMap((w) => w.slots))].sort((a, b) => a - b);
  if (slots.length === 0) {
    const names = warnings.map((w) => d.members.find((m) => m.userId === w.userId)?.name);
    return <p class="m-0 text-xs text-danger-500">Short of it: {names.join(', ')}.</p>;
  }
  const yours = new Set(warnings.filter((w) => w.userId === d.you).flatMap((w) => w.slots));
  return (
    <p class="m-0 text-xs text-danger-500">
      Broken on {slots.length === 1 ? 'slot' : 'slots'}{' '}
      {slots.map((n, i) => (
        <span key={n}>
          {i > 0 && ', '}
          {yours.has(n) ? <strong aria-label={`slot ${n}, yours`}>{n}</strong> : n}
        </span>
      ))}
      .
    </p>
  );
}

export function RulesPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const failures = setup.failures.value;
  const warnings = setup.check.value?.warnings ?? [];
  const breaking = (rule: PlanRule) => warnings.filter((w) => w.rule === rule);
  return (
    <Panel title="Rules">
      <p class="m-0 text-xs text-text-muted">
        A fixed set. Breaking a rule shows a warning and never blocks a signup.
      </p>
      {RULES.map((rule) => (
        <div key={rule.key} id={ruleAnchor(rule.rule)} class="flex flex-col gap-1">
          <Stepper
            key={`${String(d[rule.key])}:${failures[rule.key] ?? 0}`}
            label={rule.label}
            value={d[rule.key]}
            scale={rule.scale}
            step={rule.step}
            min={rule.min}
            max={rule.max}
            unit={rule.unit}
            offLabel={rule.offLabel}
            disabled={!setup.editable.value}
            error={setup.fieldErrors.value[rule.key]}
            note={rule.description}
            onCommit={(value) => void setup.save({ [rule.key]: value })}
          />
          {d[rule.key] !== null && <Breaks d={d} warnings={breaking(rule.rule)} />}
        </div>
      ))}
      <div id={ruleAnchor('spotterIsDriver')} class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
          Spotter is not the driver
        </span>
        <p class="m-0 text-xs text-text-muted">Always on. A slot’s spotter is never its driver.</p>
        <Breaks d={d} warnings={breaking('spotterIsDriver')} />
      </div>
    </Panel>
  );
}

export function HistoryPanel({ setup }: { setup: ScheduleSetup }) {
  const now = Date.now();
  return (
    <Panel title="History">
      <ul aria-label="History" class="m-0 flex list-none flex-col gap-1.5 p-0">
        {setup.changes.value.map((c) => (
          <li key={c.id} class="text-sm">
            <strong>{c.by ?? 'Someone'}</strong> {changeText(c)}{' '}
            <span class="text-xs text-text-muted">· {updatedLabel(Date.parse(c.at), now)}</span>
          </li>
        ))}
      </ul>
      {setup.hasMoreChanges.value && (
        <button type="button" class={KEY} onClick={() => void setup.loadMoreChanges()}>
          Show more
        </button>
      )}
    </Panel>
  );
}

export function OwnerPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const { route } = useLocation();
  const confirming = useSignal(false);
  const error = useSignal<string | null>(null);
  return (
    <Panel title="Schedule">
      <div class="flex flex-wrap gap-2">
        {d.can.copy && (
          <button
            type="button"
            class={KEY}
            onClick={async () => {
              const outcome = await setup.copy();
              if (outcome.ok) route(schedulePath(outcome.value.id));
              else error.value = outcome.message;
            }}
          >
            Copy
          </button>
        )}
        {d.can.delete && (
          <button type="button" class={DANGER_KEY} onClick={() => (confirming.value = true)}>
            Delete
          </button>
        )}
      </div>
      {error.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error.value}
        </p>
      )}
      {confirming.value && (
        <ConfirmDialog
          title="Delete this schedule?"
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          onClose={() => (confirming.value = false)}
          onConfirm={async () => {
            const outcome = await setup.remove();
            if (outcome.ok) route('/schedule');
            return outcome;
          }}
        >
          {`“${d.name}” is deleted for everyone on it, with its change log. This cannot be undone.`}
        </ConfirmDialog>
      )}
    </Panel>
  );
}
