import {
  HAND_SET_STATUSES,
  SCHEDULE_LIMITS as L,
  slotsOf,
  type ScheduleDetail,
  type ScheduleSettingKey,
  type ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, DANGER_KEY } from '@/components/dialog';
import { AppLayout } from '@/components/layout/app-layout';
import { ScheduleSetup } from '@/models/schedule-setup.model';
import { updatedLabel } from '@/routes/stream-control/overlays.utils';
import { copyText } from '@/utilities/clipboard';
import {
  changeText,
  schedulePath,
  slotTimeText,
  STATUS_BANNERS,
  STATUS_LABELS,
  statusState,
  thresholdPercent,
} from './schedule.utils';
import { LapTimeField, StartField, Stepper, Switch, TextField } from './setup-fields';

// A schedule's setup page (Docs/Specs/schedule-core.md §3, Setup; mockup schedule-setup.html, cut to sub-project 1).

const PANEL = 'ht-plate flex flex-col gap-3 p-4';

function Panel({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section aria-label={title} class={PANEL}>
      <h2 class="ht-plate-title m-0">{title}</h2>
      {children}
    </section>
  );
}

export function SetupPage({ setup: given }: { setup?: ScheduleSetup }) {
  const { params } = useRoute();
  const id = Number(params.id);
  const setup = useMemo(() => given ?? new ScheduleSetup(id), [given, id]);
  useEffect(() => void setup.load(), [setup]);
  const detail = setup.detail.value;

  return (
    <AppLayout>
      <div class="mx-auto flex w-full max-w-7xl flex-col gap-4">
        <a class="text-sm" href="/schedule">
          ← Schedules
        </a>
        {setup.status.value === 'error' && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {setup.error.value}
          </p>
        )}
        {detail ? (
          <Setup setup={setup} d={detail} />
        ) : (
          setup.status.value === 'loading' && <p class="m-0 text-sm text-text-muted">Loading…</p>
        )}
      </div>
    </AppLayout>
  );
}

function Setup({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const actionError = useSignal<string | null>(null);
  const run = async (action: () => Promise<{ ok: boolean; message?: string }>) => {
    const outcome = await action();
    actionError.value = outcome.ok ? null : (outcome.message ?? null);
  };

  return (
    <>
      <Header setup={setup} d={d} run={run} />
      <Banner d={d} run={(status) => run(() => setup.setStatus(status))} />
      {actionError.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {actionError.value}
        </p>
      )}
      <div class="grid items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)_22rem]">
        <div class="flex flex-col gap-4">
          <SetupPanel setup={setup} d={d} />
          <RosterPanel d={d} remove={(userId) => run(() => setup.removeMember(userId))} />
        </div>
        <SlotsPanel d={d} />
        <div class="flex flex-col gap-4">
          <SharePanel d={d} />
          <RulesPanel setup={setup} d={d} />
          <HistoryPanel setup={setup} />
          {(d.can.copy || d.can.delete) && <OwnerPanel setup={setup} d={d} />}
        </div>
      </div>
    </>
  );
}

function Header({
  setup,
  d,
  run,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  run: (action: () => Promise<{ ok: boolean; message?: string }>) => Promise<void>;
}) {
  const failures = setup.failures.value.name ?? 0;
  return (
    <section class="ht-plate flex flex-wrap items-center gap-3 p-4">
      {setup.editable.value ? (
        <input
          key={`${d.name}:${failures}`}
          class={`${INPUT} max-w-xl text-lg font-bold`}
          aria-label="Schedule name"
          defaultValue={d.name}
          maxLength={L.nameLength}
          onChange={(e) => {
            const name = e.currentTarget.value.trim();
            if (name === '') e.currentTarget.value = d.name;
            else if (name !== d.name) void setup.save({ name });
          }}
        />
      ) : (
        <h1 class="m-0 text-xl font-bold">{d.name}</h1>
      )}
      <span class="ht-tag" data-state={statusState(d.status)}>
        {STATUS_LABELS[d.status]}
      </span>
      <span class="flex-1" />
      {d.can.setStatus && (
        <div role="group" aria-label="Status" class="flex flex-wrap gap-2">
          {HAND_SET_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              class={KEY}
              aria-pressed={d.status === status}
              onClick={() => void run(() => setup.setStatus(status))}
            >
              {STATUS_LABELS[status]}
            </button>
          ))}
        </div>
      )}
      {setup.fieldErrors.value.name && (
        <p role="alert" class="m-0 w-full text-xs text-danger-500">
          {setup.fieldErrors.value.name}
        </p>
      )}
    </section>
  );
}

function Banner({
  d,
  run,
}: {
  d: ScheduleDetail;
  run: (status: (typeof HAND_SET_STATUSES)[number]) => void;
}) {
  const banner = STATUS_BANNERS[d.status];
  return (
    <div
      role="status"
      class="flex flex-wrap items-center gap-3 rounded-theme border border-border bg-surface p-3"
    >
      <p class="m-0 flex-1 text-sm">
        <strong>{banner.title}</strong> <span class="text-text-muted">{banner.body}</span>
      </p>
      {banner.next && d.can.setStatus && (
        <button type="button" class={KEY} onClick={() => run(banner.next!.status)}>
          {banner.next.label}
        </button>
      )}
    </div>
  );
}

function SetupPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const disabled = !setup.editable.value;
  const errors = setup.fieldErrors.value;
  const failures = setup.failures.value;
  const save = (patch: ScheduleSettingsPatch) => void setup.save(patch);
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
        onCommit={(durationMin) => save({ durationMin })}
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
        onCommit={(stintMin) => save({ stintMin })}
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
    </Panel>
  );
}

function RosterPanel({ d, remove }: { d: ScheduleDetail; remove: (userId: number) => void }) {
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
                onClick={() => remove(m.userId)}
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
    </Panel>
  );
}

function SharePanel({ d }: { d: ScheduleDetail }) {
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

function RulesPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const failures = setup.failures.value;
  return (
    <Panel title="Rules">
      <p class="m-0 text-xs text-text-muted">
        A fixed set. Breaking a rule shows a warning and never blocks a signup.
      </p>
      {RULES.map((rule) => (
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
      ))}
      <div class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
          Spotter is not the driver
        </span>
        <p class="m-0 text-xs text-text-muted">Always on. A slot’s spotter is never its driver.</p>
      </div>
    </Panel>
  );
}

function SlotsPanel({ d }: { d: ScheduleDetail }) {
  const slots = slotsOf(d);
  return (
    <Panel title="Slots">
      {slots.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">
          Set the duration and stint length to see the slots.
        </p>
      ) : (
        <ol aria-label="Slots" class="m-0 flex list-none flex-col p-0">
          {slots.map((slot) => (
            <li
              key={slot.n}
              class="grid grid-cols-[3rem_1fr] border-t border-border py-1.5 text-sm"
            >
              <span class="font-bold">{slot.n}</span>
              <span class="text-text-muted">
                {slotTimeText(d.startsAt, slot.startMin)} – {slotTimeText(d.startsAt, slot.endMin)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function HistoryPanel({ setup }: { setup: ScheduleSetup }) {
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

function OwnerPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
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
