import {
  POSITION_ROLES,
  type ForecastSlot,
  type PlanWarning,
  type ScheduleActuals,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { KEY, TOUCH_KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { CorrectDrawer } from '@/routes/schedule/correct-drawer';
import { alertText } from '@/routes/schedule/alerts.utils';
import { Panel } from '@/routes/schedule/setup-panels';
import { ActualLine, PinToggle, PositionChips } from '@/routes/schedule/slot-actions';
import { clock, schedulePath, warningText } from '@/routes/schedule/schedule.utils';
import { MemberName } from './member-chip';
import { diffText, nameOf } from './schedule-view.utils';

// Every slot of the forecast, or of a previewed way to adjust, with its detail (Docs/Specs/schedule-live-view.md §2.4,
// schedule-adjust-view.md §2.4): what was driven and is under way first, then what is ahead, then what is dropped.
// Each row links to the slot on the schedule's page. A slot the plan has can be edited in place (Docs/Specs/
// schedule-phone.md §1): Edit opens its driver and spotter chips, Pin and Correct, one row at a time.

const RANK: Record<ForecastSlot['state'], number> = {
  done: 0,
  running: 0,
  ahead: 1,
  added: 1,
  dropped: 2,
};

export function SlotList({
  d,
  rows,
  actuals,
  warnings,
  title = 'Slots',
  setup,
  editable = false,
}: {
  d: ScheduleDetail;
  /** The forecast's slots, or a previewed way to adjust's (`previewRowsOf`). */
  rows: readonly ForecastSlot[];
  actuals: ScheduleActuals | null;
  warnings: readonly PlanWarning[];
  title?: string;
  /** The page's model, for the actions; with `editable`, slots the plan has can be edited in place. */
  setup?: ScheduleSetup;
  /** False while a way to adjust is previewed: the rows are then the suggestion, not the plan. */
  editable?: boolean;
}) {
  const open = useSignal<number | null>(null);
  // The stint whose slot is being corrected: the drawer follows it if a correction moves it to another slot.
  const correcting = useSignal<number | null>(null);
  useEffect(() => {
    if (!editable) open.value = null;
  }, [editable, open]);
  const slots = [...rows].sort((a, b) => RANK[a.state] - RANK[b.state] || a.slotNo - b.slotNo);
  // Only slots the plan has: an added slot is the forecast's, and the server takes no position past the plan.
  const canEdit = (s: ForecastSlot) =>
    editable &&
    setup !== undefined &&
    (s.state === 'done' || s.state === 'running' || s.state === 'ahead');
  const holderOf = (slotNo: number, role: string) =>
    setup?.positions.value.find((p) => p.slotNo === slotNo && p.role === role)?.userId;
  const replaced = setup?.replaced.value;
  return (
    <Panel title={title}>
      {editable && replaced && (
        <div role="status" class="flex items-center gap-2 text-sm">
          <span class="flex-1">
            You replaced {nameOf(d, replaced.userId)} as {replaced.role} on slot {replaced.slotNo}.
          </span>
          <button type="button" class={KEY} onClick={() => setup!.dismissReplaced()}>
            OK
          </button>
        </div>
      )}
      {editable && setup?.positionError.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {setup.positionError.value}
        </p>
      )}
      <ol aria-label="Forecast slots" class="m-0 flex list-none flex-col p-0">
        {slots.map((s) => {
          const laps = actuals?.periods.find((p) => p.slotNo === s.slotNo)?.laps;
          const dropped = s.state === 'dropped';
          const own = warnings.filter((w) => w.slots.includes(s.slotNo));
          return (
            <li
              key={s.slotNo}
              aria-label={`Slot ${s.slotNo}`}
              data-state={s.state}
              class={`flex flex-col gap-1 border-t border-border py-2 text-sm ${
                s.state === 'running' ? 'rounded-theme-sm bg-brand-500/10 px-2' : ''
              } ${dropped ? 'text-text-muted line-through' : ''}`}
            >
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
                <a class="font-bold text-brand-500" href={`${schedulePath(d.id)}#slot-${s.slotNo}`}>
                  Slot {s.slotNo}
                </a>
                <MemberName d={d} userId={s.driverId} />
                <span>
                  <span class="text-text-muted">Spotter </span>
                  {nameOf(d, s.spotterId) ?? 'Open'}
                </span>
                <span class="whitespace-nowrap">
                  {clock(s.start)} – {clock(s.end)}
                </span>
                {s.plannedStart && s.diffMin !== null && s.diffMin !== 0 && (
                  <span class="whitespace-nowrap text-text-muted">
                    planned {clock(s.plannedStart)} ({diffText(s.diffMin)})
                  </span>
                )}
                {laps !== undefined && <span>{laps} laps</span>}
                {s.state === 'running' && (
                  <span class="ht-tag" data-state="on">
                    In the car
                  </span>
                )}
                {s.state === 'added' && <span class="text-text-muted">added</span>}
                {setup && alertText(setup.alerts.value, s.slotNo) && (
                  <span class="text-text-muted">{alertText(setup.alerts.value, s.slotNo)}</span>
                )}
                {dropped && <span>dropped</span>}
                {canEdit(s) && (
                  <button
                    type="button"
                    class={`${TOUCH_KEY} ml-auto`}
                    aria-expanded={open.value === s.slotNo}
                    aria-controls={`plan-slot-${s.slotNo}`}
                    onClick={() => (open.value = open.value === s.slotNo ? null : s.slotNo)}
                  >
                    Edit
                  </button>
                )}
              </div>
              {canEdit(s) && open.value === s.slotNo && (
                <PlanSlot
                  d={d}
                  setup={setup!}
                  slotNo={s.slotNo}
                  actuals={actuals}
                  holderOf={holderOf}
                  onCorrect={(no) => (correcting.value = no)}
                />
              )}
              {own.length > 0 && (
                <ul class="m-0 flex list-none flex-col gap-0.5 p-0 text-danger-500">
                  {own.map((w) => (
                    <li key={`${w.rule}:${w.userId}`}>
                      ⚠ {warningText(w, nameOf(d, w.userId) ?? 'Someone', d)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      {setup && correcting.value !== null && (
        <CorrectDrawer
          setup={setup}
          d={d}
          stintNo={correcting.value}
          onClose={() => (correcting.value = null)}
        />
      )}
    </Panel>
  );
}

/** A slot of the plan, edited in place: its chips, Pin while not locked, and what happened in it with Correct. */
function PlanSlot({
  d,
  setup,
  slotNo,
  actuals,
  holderOf,
  onCorrect,
}: {
  d: ScheduleDetail;
  setup: ScheduleSetup;
  slotNo: number;
  actuals: ScheduleActuals | null;
  holderOf: (slotNo: number, role: string) => number | undefined;
  onCorrect: (stintNo: number) => void;
}) {
  // Driven or under way: locked against every change to the plan (Docs/Specs/schedule-locks-pins.md).
  const locked = slotNo <= d.lockedThrough;
  const pinned = setup.pins.value.includes(slotNo);
  const driver = holderOf(slotNo, 'driver');
  return (
    <div
      id={`plan-slot-${slotNo}`}
      aria-label={`Plan, slot ${slotNo}`}
      class="flex flex-col gap-2 rounded-theme-sm border border-border p-2"
    >
      <div class="flex items-center gap-2">
        <span class="text-xs font-bold tracking-widest text-text-muted uppercase">Plan</span>
        {!locked && (
          <PinToggle
            slotNo={slotNo}
            pinned={pinned}
            class="ml-auto"
            onToggle={() => void setup.setPin(slotNo, !pinned)}
          />
        )}
      </div>
      <div class="mt-2 grid gap-4 md:mt-0 md:grid-cols-2 md:gap-2">
        {POSITION_ROLES.map((role) => (
          <PositionChips
            key={role}
            d={d}
            locked={locked}
            slotNo={slotNo}
            role={role}
            holder={holderOf(slotNo, role)}
            onTap={(userId) => void setup.setPosition(slotNo, role, userId)}
          />
        ))}
      </div>
      <ActualLine
        period={actuals?.periods.find((p) => p.slotNo === slotNo)}
        planned={driver === undefined ? null : (nameOf(d, driver) ?? null)}
        plannedId={driver ?? null}
        onCorrect={onCorrect}
      />
    </div>
  );
}
