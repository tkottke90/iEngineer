import type { Availability, AvailabilityLevel } from '@iracing-engineer/types';
import { hourLabel } from './schedule.utils';

// The hours of a race, each open, rather not or can't (Docs/Specs/schedule-signup.md §4; R3, R4, SU10), in the viewer's
// local time. Controlled: the drawer holds the draft (Docs/Specs/schedule-my-settings.md §3).

type Level = AvailabilityLevel | 'open';
const NEXT: Record<Level, Level> = { open: 'soft', soft: 'hard', hard: 'open' };
const LEVEL_LABELS: Record<Level, string> = { open: 'Open', soft: 'Rather not', hard: 'Can’t' };
const LEVEL_CLASSES: Record<Level, string> = {
  open: 'border-border',
  soft: 'border-warning-500 text-warning-500',
  hard: 'border-danger-500 text-danger-500 font-bold',
};

/** A tap cycles an hour open → rather not → can't. `hours` are UTC hour keys (`raceHours`). */
export function HourGrid({
  hours,
  value,
  onChange,
  disabled = false,
}: {
  hours: readonly string[];
  value: Availability;
  onChange: (next: Availability) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label="Hours" class="grid grid-cols-3 gap-1 sm:grid-cols-4">
      {hours.map((h) => {
        // A missing hour is open.
        const level: Level = (value[h] as AvailabilityLevel | undefined) ?? 'open';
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
              const rest = { ...value };
              delete rest[h];
              onChange(next === 'open' ? rest : { ...rest, [h]: next });
            }}
          >
            <span>{hourLabel(h)}</span>
            {level !== 'open' && <span>{LEVEL_LABELS[level]}</span>}
          </button>
        );
      })}
    </div>
  );
}
