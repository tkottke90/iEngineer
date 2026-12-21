import type {
  ForecastSlot,
  PlanWarning,
  ScheduleActuals,
  ScheduleDetail,
} from '@iracing-engineer/types';
import { Panel } from '@/routes/schedule/setup-panels';
import { clock, schedulePath, warningText } from '@/routes/schedule/schedule.utils';
import { MemberName } from './member-chip';
import { diffText, nameOf } from './schedule-view.utils';

// Every slot of the forecast, or of a previewed way to adjust, with its detail (Docs/Specs/schedule-live-view.md §2.4,
// schedule-adjust-view.md §2.4): what was driven and is under way first, then what is ahead, then what is dropped.
// Each row links to the slot on the schedule's page, where its actions are.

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
}: {
  d: ScheduleDetail;
  /** The forecast's slots, or a previewed way to adjust's (`previewRowsOf`). */
  rows: readonly ForecastSlot[];
  actuals: ScheduleActuals | null;
  warnings: readonly PlanWarning[];
  title?: string;
}) {
  const slots = [...rows].sort((a, b) => RANK[a.state] - RANK[b.state] || a.slotNo - b.slotNo);
  return (
    <Panel title={title}>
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
                s.state === 'running' ? 'rounded-theme-sm bg-brand-500/15 px-2' : ''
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
                <span>
                  {clock(s.start)} – {clock(s.end)}
                </span>
                {s.plannedStart && s.diffMin !== null && s.diffMin !== 0 && (
                  <span class="text-text-muted">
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
                {dropped && <span>dropped</span>}
              </div>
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
    </Panel>
  );
}
