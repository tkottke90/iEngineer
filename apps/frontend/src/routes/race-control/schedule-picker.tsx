import type { LiveScheduleChoice } from '@iracing-engineer/types';
import type { ReadonlySignal } from '@preact/signals';
import { INPUT } from '@/components/camera/camera-controls';

/**
 * Which Live schedule race control shows (L7, Docs/Specs/schedule-session-link.md §3). Only a member of two or more sees
 * it: with one, race control opens straight on it.
 */
export function SchedulePicker({
  schedules,
  scheduleId,
  onPick,
}: {
  schedules: ReadonlySignal<LiveScheduleChoice[]>;
  scheduleId: ReadonlySignal<number | null>;
  onPick: (scheduleId: number) => void;
}) {
  if (schedules.value.length < 2) return null;
  return (
    <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
      Schedule
      <select
        class={INPUT}
        value={scheduleId.value === null ? '' : String(scheduleId.value)}
        onChange={(e) => {
          const id = Number(e.currentTarget.value);
          if (id > 0) onPick(id);
        }}
      >
        {scheduleId.value === null && <option value="">Choose a schedule</option>}
        {schedules.value.map((s) => (
          <option key={s.id} value={String(s.id)}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}
