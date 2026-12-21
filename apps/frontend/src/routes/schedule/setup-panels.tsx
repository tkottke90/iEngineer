import {
  slotsOf,
  type PlanRule,
  type PlanWarning,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { copyText } from '@/utilities/clipboard';
import {
  durationText,
  lapTimeText,
  offPlanText,
  repairsText,
  ruleAnchor,
  startText,
  stintsText,
} from './schedule.utils';
import { RULES, SetupDrawer, SPOTTER_RULE } from './setup-drawer';

// The schedule page's panels for its setup and rules, roster and sharing (Docs/Specs/schedule-core.md §3, Setup;
// schedule-setup-drawer.md §1 for the setup summary; schedule-signup.md §4 for each rule's breaking slots).

const PANEL = 'ht-plate flex flex-col gap-3 p-4';

export function Panel({
  title,
  action,
  id,
  children,
}: {
  title: string;
  /** A control in the title row, such as Edit. */
  action?: ComponentChildren;
  /** An anchor other pages link to, such as `history`. */
  id?: string;
  children: ComponentChildren;
}) {
  return (
    <section id={id} aria-label={title} class={PANEL}>
      <div class="flex items-center justify-between gap-2">
        <h2 class="ht-plate-title m-0">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A summary row: a label and its value, in a two-column `dl`. */
export function Row({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <>
      <dt class="text-xs font-bold tracking-widest text-text-muted uppercase">{label}</dt>
      <dd class="m-0 text-sm">{children}</dd>
    </>
  );
}

export function SetupPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const editing = useSignal(false);
  const warnings = setup.check.value?.warnings ?? [];
  const breaking = (rule: PlanRule) => warnings.filter((w) => w.rule === rule);
  return (
    <Panel
      title="Setup"
      action={
        d.can.editSetup && (
          <button type="button" class={KEY} onClick={() => (editing.value = true)}>
            Edit
          </button>
        )
      }
    >
      <dl class="m-0 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5">
        <Row label="Event">{d.event ?? 'None'}</Row>
        <Row label="Starts">{startText(d.startsAt)}</Row>
        <Row label="Duration">
          {d.durationMin === null ? 'Not set' : durationText(d.durationMin)}
        </Row>
        <Row label="Stints">{stintsText(d.stintMin, slotsOf(d).length)}</Row>
        <Row label="Lap time">{lapTimeText(d.lapTimeMs) || 'Not set'}</Row>
        <Row label="Off plan">{offPlanText(d.offPlanMin, d.stintMin)}</Row>
        <Row label="Repairs">{repairsText(d.repairThresholdS, d.repairAlerts)}</Row>
      </dl>
      <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">Rules</h3>
      <ul aria-label="Rules" class="m-0 flex list-none flex-col gap-2 p-0">
        {RULES.map((rule) => {
          const value = d[rule.key];
          return (
            <li key={rule.key} id={ruleAnchor(rule.rule)} class="flex flex-col gap-0.5">
              <p class="m-0 text-sm">{value === null ? rule.off : rule.on(value)}</p>
              {value !== null && <Breaks d={d} warnings={breaking(rule.rule)} />}
            </li>
          );
        })}
        <li id={ruleAnchor('spotterIsDriver')} class="flex flex-col gap-0.5">
          <p class="m-0 text-sm">{SPOTTER_RULE}</p>
          <Breaks d={d} warnings={breaking('spotterIsDriver')} />
        </li>
      </ul>
      {editing.value && <SetupDrawer setup={setup} d={d} onDone={() => (editing.value = false)} />}
    </Panel>
  );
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
