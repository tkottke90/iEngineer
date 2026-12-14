import type { DashboardDTO, RaceState } from '@iracing-engineer/types';
import type { LiveSnapshot } from '@/models/live-state.model';

/** Replaced by the full Driver view (spec section 4). */
export function DriverView(_: { race: LiveSnapshot<RaceState>; dashboard: LiveSnapshot<DashboardDTO> }) {
  return (
    <section aria-labelledby="driver-title" class="ht-plate">
      <h2 id="driver-title" class="ht-plate-title">
        Driver
      </h2>
    </section>
  );
}
