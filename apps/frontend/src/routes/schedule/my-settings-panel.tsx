import { raceHours, type PlanCheck, type ScheduleDetail } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { MySettingsDrawer } from './my-settings-drawer';
import { browserZone, hourRanges, preferredRanges, unmetText, withinRace } from './schedule.utils';
import { Panel } from './setup-panels';

// The caller's own settings for this schedule, summarised (Docs/Specs/schedule-my-settings.md §2): availability (R3,
// SU10), driving preferences (PF2) and the alert lead time (R5). Edit opens the drawer that changes them.

function Row({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <>
      <dt class="text-xs font-bold tracking-widest text-text-muted uppercase">{label}</dt>
      <dd class="m-0 text-sm">{children}</dd>
    </>
  );
}

export function MySettingsPanel({
  setup,
  d,
  check,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  check: PlanCheck;
}) {
  const editing = useSignal(false);
  const me = d.members.find((m) => m.userId === d.you);
  if (!me) return null;

  const window = raceHours(d);
  const marked = withinRace(me.availability, window);
  const hoursAt = (level: 'hard' | 'soft') =>
    hourRanges(Object.keys(marked).filter((h) => marked[h] === level)) || 'None';
  const zone = me.timeZone && me.timeZone !== browserZone() ? ` (${me.timeZone})` : '';
  const missed = unmetText(check.unmet.find((u) => u.userId === d.you));

  return (
    <Panel
      title="My availability & preferences"
      action={
        d.can.editOwn && (
          <button type="button" class={KEY} onClick={() => (editing.value = true)}>
            Edit
          </button>
        )
      }
    >
      <dl class="m-0 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5">
        {window.length === 0 ? (
          <Row label="Availability">Waits for the owner to set the start time and duration</Row>
        ) : me.availabilitySet ? (
          <>
            <Row label="Can’t">{hoursAt('hard')}</Row>
            <Row label="Rather not">{hoursAt('soft')}</Row>
          </>
        ) : (
          <Row label="Availability">Not set yet</Row>
        )}
        {me.preferencesSet ? (
          <>
            <Row label="Prefers">
              {me.preferredHours.length === 0
                ? 'None'
                : `${preferredRanges(me.preferredHours)}${zone}`}
            </Row>
            <Row label="Target">
              {me.targetStints === null
                ? 'No target'
                : `${me.targetStints} ${me.targetStints === 1 ? 'stint' : 'stints'}`}
            </Row>
          </>
        ) : (
          <Row label="Preferences">Not set yet</Row>
        )}
        <Row label="Alerts">{me.alertLeadMin} min before your turn</Row>
      </dl>
      {missed.length > 0 && (
        <ul aria-label="Preferences the plan misses" class="m-0 list-none p-0 text-xs">
          {missed.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {editing.value && (
        <MySettingsDrawer setup={setup} d={d} onDone={() => (editing.value = false)} />
      )}
    </Panel>
  );
}
