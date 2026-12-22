import type {
  ActualPeriod,
  PositionRole,
  ScheduleDetail,
  SchedulePosition,
} from '@iracing-engineer/types';
import { TOUCH_KEY } from '@/components/camera/camera-controls';
import { spotterText } from './correct-drawer';
import { clock, initials } from './schedule.utils';

// A slot's pieces, shared by the signup list and Race Control's Schedule view (Docs/Specs/schedule-phone.md §1): one
// role's chips, the Pin toggle, and what happened in the slot with Correct.

const ROLE_LABELS: Record<PositionRole, string> = { driver: 'Driver', spotter: 'Spotter' };

/** One role's chips: tapping a name sets it, tapping the name already set clears it (SU1–SU3). */
export function PositionChips({
  d,
  locked,
  slotNo,
  role,
  holder,
  onTap,
}: {
  d: ScheduleDetail;
  /** A slot driven or under way: shown, never changed. */
  locked: boolean;
  slotNo: number;
  role: PositionRole;
  holder: SchedulePosition['userId'] | undefined;
  onTap: (userId: number | null) => void;
}) {
  const label = ROLE_LABELS[role];
  if (!d.can.setPosition || locked) {
    const name = d.members.find((m) => m.userId === holder)?.name;
    return (
      <p class="m-0 text-sm">
        <span class="text-xs text-text-muted uppercase">{label}</span> {name ?? 'Open'}
      </p>
    );
  }
  return (
    <div role="group" aria-label={`${label}, slot ${slotNo}`} class="flex items-start gap-1.5">
      {/* As tall as a chip, so the label sits level with the first row; wrapped chips line up under the first. */}
      <span class="flex min-h-10 w-16 shrink-0 items-center text-xs text-text-muted uppercase md:min-h-7">
        {label}
      </span>
      <div class="flex flex-wrap gap-1.5">
        {d.members.map((m) => {
          const set = holder === m.userId;
          return (
            <button
              key={m.userId}
              type="button"
              aria-pressed={set}
              // Initials on the key; the full name for screen readers and on hover (Docs/Specs/schedule-member-initials.md).
              aria-label={m.name}
              title={set ? `Clear ${m.name}` : `Set ${m.name}`}
              class={`min-h-10 min-w-10 rounded-theme border px-2 text-center text-xs md:min-h-7 ${
                set ? 'font-bold text-black' : 'text-text-muted'
              }`}
              style={{ borderColor: m.colour, background: set ? m.colour : 'transparent' }}
              onClick={() => onTap(set ? null : m.userId)}
            >
              {initials(m.name)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Pins or unpins a slot, so generation and the ways to adjust leave it as it is (Docs/Specs/schedule-locks-pins.md). */
export function PinToggle({
  slotNo,
  pinned,
  onToggle,
  class: extra = '',
}: {
  slotNo: number;
  pinned: boolean;
  onToggle: () => void;
  class?: string;
}) {
  return (
    <button
      type="button"
      class={`${TOUCH_KEY} ${extra}`}
      aria-pressed={pinned}
      title={pinned ? `Unpin slot ${slotNo}` : `Pin slot ${slotNo}`}
      onClick={onToggle}
    >
      {pinned ? 'Unpin' : 'Pin'}
    </button>
  );
}

/**
 * What happened in a slot once the race runs (Docs/Specs/schedule-actuals.md §3): who drove its running period, how
 * many laps, who spotted, and whether it differs from the plan or telemetry went missing during it. A value set by hand
 * says so (Docs/Specs/schedule-corrections.md §3).
 */
export function ActualLine({
  period,
  planned,
  plannedId,
  onCorrect,
}: {
  period: ActualPeriod | undefined;
  planned: string | null;
  plannedId: number | null;
  onCorrect?: (stintNo: number) => void;
}) {
  if (!period) return null;
  const who = `${period.driver?.name ?? 'driver unconfirmed'}${period.manual.driver ? ' (manual)' : ''}`;
  const different =
    planned !== null && period.driver !== null && period.driver.userId !== plannedId;
  const laps = `${period.laps} ${period.laps === 1 ? 'lap' : 'laps'}`;
  const corrected = period.stints.some((s) => s.manual.start || s.manual.end);
  return (
    <div aria-label="What happened" class="flex flex-wrap items-center gap-x-2 text-xs">
      {period.running ? (
        <span class="font-bold text-brand-500">
          Now: {who} · {laps} so far
        </span>
      ) : (
        <span>
          Driven by {who} · {laps} · {clock(period.startedAt)}–{clock(period.endedAt!)}
          {corrected && ' (manual)'}
        </span>
      )}
      <span class="text-text-muted">{spotterText(period)}</span>
      {period.manual.slot && <span class="text-text-muted">Slot set by hand</span>}
      {different && <span class="text-text-muted">Planned: {planned}</span>}
      {period.affectedByGap && (
        <span class="text-warning-500">Telemetry gap: check this stint</span>
      )}
      {onCorrect && period.stintNos.length > 0 && (
        <button
          type="button"
          class={`${TOUCH_KEY} ml-auto`}
          onClick={() => onCorrect(period.stintNos[0]!)}
        >
          Correct
        </button>
      )}
    </div>
  );
}
