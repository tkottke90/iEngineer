import type { ReadonlySignal } from '@preact/signals';
import type { LiveScope, RaceState } from '@iracing-engineer/types';
import { INPUT } from '@/components/camera/camera-controls';

/**
 * Admins pick the car race control shows (Docs/Specs/live-views.md §4); members see their own car and get no picker.
 * The player car is the one with full telemetry.
 */
export function CarPicker({
  race,
  scope,
  onSelect,
}: {
  race: ReadonlySignal<RaceState | null>;
  scope: ReadonlySignal<LiveScope | null>;
  onSelect: (carIdx: number) => void;
}) {
  const s = scope.value;
  const data = race.value;
  if (!s?.isAdmin || !data) return null;
  const player = data.session?.playerCarIdx ?? null;
  const cars = Object.values(data.field).sort(
    (a, b) => (a.position || 999) - (b.position || 999) || a.carIdx - b.carIdx,
  );
  if (cars.length === 0) return null;

  return (
    <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
      Car
      <select
        class={INPUT}
        value={String(s.carIdx ?? '')}
        onChange={(e) => onSelect(Number(e.currentTarget.value))}
      >
        {cars.map((car) => (
          <option key={car.carIdx} value={String(car.carIdx)}>
            #{car.carNumber} {car.driverName}
            {car.carIdx === player ? ' · full telemetry' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}
