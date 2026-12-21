import {
  type ActualPeriod,
  POSITION_ROLES,
  type PlanCheck,
  type PositionRole,
  type ScheduleDetail,
  type SchedulePosition,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { CorrectDrawer, spotterText } from './correct-drawer';
import { Panel } from './setup-panels';
import { clock, RULE_NAMES, schedulePath, slotTimeText } from './schedule.utils';

// The signup list (Docs/Specs/schedule-signup.md §4; mockup schedule-setup.html): every slot's driver and spotter
// positions, one chip per member. Tapping a name sets it; tapping the name already set clears it (SU1–SU3).

type Filter = 'all' | 'open' | 'mine';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'mine', label: 'Mine' },
];

const ROLE_LABELS: Record<PositionRole, string> = { driver: 'Driver', spotter: 'Spotter' };

export function SignupList({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const filter = useSignal<Filter>('all');
  // The stint whose slot is being corrected: the drawer follows it if a correction moves it to another slot.
  const correcting = useSignal<number | null>(null);
  const check = setup.check.value;
  if (!check || check.slots.length === 0) {
    return (
      <Panel title="Signup">
        <p class="m-0 text-sm text-text-muted">
          Set the duration and stint length to see the slots.
        </p>
      </Panel>
    );
  }

  const holders = new Map(
    setup.positions.value.map((p) => [`${p.slotNo}:${p.role}`, p.userId] as const),
  );
  const holderOf = (slotNo: number, role: PositionRole) => holders.get(`${slotNo}:${role}`);
  const nameOf = (userId: number) => d.members.find((m) => m.userId === userId)?.name ?? 'Someone';
  const actuals = setup.actuals.value;
  const pins = setup.pins.value;
  const shown = check.slots.filter((slot) => {
    const held = POSITION_ROLES.map((role) => holderOf(slot.n, role));
    if (filter.value === 'open') return held.includes(undefined);
    if (filter.value === 'mine') return held.includes(d.you);
    return true;
  });
  const replaced = setup.replaced.value;

  return (
    <Panel
      title="Signup"
      action={
        d.can.generate && (
          <a class={KEY} href={`${schedulePath(d.id)}/generate`}>
            Generate a plan
          </a>
        )
      }
    >
      <div role="group" aria-label="Show slots" class="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            class={KEY}
            aria-pressed={filter.value === f.value}
            onClick={() => (filter.value = f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      {replaced && (
        <div role="status" class="flex items-center gap-2 text-sm">
          <span class="flex-1">
            You replaced {nameOf(replaced.userId)} as {replaced.role} on slot {replaced.slotNo}.
          </span>
          <button type="button" class={KEY} onClick={() => setup.dismissReplaced()}>
            OK
          </button>
        </div>
      )}
      {setup.positionError.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {setup.positionError.value}
        </p>
      )}
      {shown.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">
          {filter.value === 'mine' ? 'You hold no positions yet.' : 'Every position has a name.'}
        </p>
      ) : (
        <ol aria-label="Slots" class="m-0 flex list-none flex-col p-0">
          {shown.map((slot) => {
            const driver = holderOf(slot.n, 'driver');
            const before = slot.n > 1 ? holderOf(slot.n - 1, 'driver') : undefined;
            const mine = POSITION_ROLES.some((role) => holderOf(slot.n, role) === d.you);
            // Driven or under way: locked against every change to the plan (Docs/Specs/schedule-locks-pins.md).
            const locked = slot.n <= d.lockedThrough;
            const running = actuals?.periods.some((p) => p.slotNo === slot.n && p.running);
            const pinned = pins.includes(slot.n);
            return (
              <li
                key={slot.n}
                id={`slot-${slot.n}`}
                aria-label={`Slot ${slot.n}`}
                data-turn-start={slot.n > 1 && driver !== before ? '' : undefined}
                data-pinned={pinned ? '' : undefined}
                class={`flex flex-col gap-2 border-t py-2 ${
                  slot.n > 1 && driver !== before ? 'border-t-2 border-brand-500' : 'border-border'
                } ${mine ? 'bg-brand-500/15' : ''} ${
                  pinned ? 'rounded-theme-sm outline outline-1 outline-brand-500/60' : ''
                }`}
              >
                <div class="flex items-center gap-3 text-sm">
                  <span class="font-bold">{slot.n}</span>
                  <span class="text-text-muted">
                    {slotTimeText(d.startsAt, slot.startMin)} –{' '}
                    {slotTimeText(d.startsAt, slot.endMin)}
                  </span>
                  {locked && (
                    <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
                      {running ? 'Under way' : 'Driven'}
                    </span>
                  )}
                  {pinned && (
                    <span class="text-xs font-bold tracking-widest text-brand-500 uppercase">
                      Pinned
                    </span>
                  )}
                  {d.can.setPosition && !locked && (
                    <button
                      type="button"
                      class={`${KEY} ml-auto`}
                      aria-pressed={pinned}
                      title={pinned ? `Unpin slot ${slot.n}` : `Pin slot ${slot.n}`}
                      onClick={() => void setup.setPin(slot.n, !pinned)}
                    >
                      {pinned ? 'Unpin' : 'Pin'}
                    </button>
                  )}
                </div>
                <div class="grid gap-2 md:grid-cols-2">
                  {POSITION_ROLES.map((role) => (
                    <Position
                      key={role}
                      d={d}
                      locked={locked}
                      slotNo={slot.n}
                      role={role}
                      holder={holderOf(slot.n, role)}
                      onTap={(userId) => void setup.setPosition(slot.n, role, userId)}
                    />
                  ))}
                </div>
                <Conflicts check={check} slotNo={slot.n} nameOf={nameOf} />
                <ActualLine
                  period={actuals?.periods.find((p) => p.slotNo === slot.n)}
                  planned={driver === undefined ? null : nameOf(driver)}
                  plannedId={driver ?? null}
                  // Any member, until the race is completed (Docs/Specs/schedule-corrections.md §3).
                  onCorrect={d.can.setPosition ? (no) => (correcting.value = no) : undefined}
                />
              </li>
            );
          })}
        </ol>
      )}
      {correcting.value !== null && (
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

function Position({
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
    <div
      role="group"
      aria-label={`${label}, slot ${slotNo}`}
      class="flex flex-wrap items-center gap-1.5"
    >
      <span class="w-16 text-xs text-text-muted uppercase">{label}</span>
      {d.members.map((m) => {
        const set = holder === m.userId;
        return (
          <button
            key={m.userId}
            type="button"
            aria-pressed={set}
            title={set ? `Clear ${m.name}` : `Set ${m.name}`}
            class={`min-h-10 rounded-theme border px-2 text-xs md:min-h-7 ${
              set ? 'font-bold text-black' : 'text-text-muted'
            }`}
            style={{ borderColor: m.colour, background: set ? m.colour : 'transparent' }}
            onClick={() => onTap(set ? null : m.userId)}
          >
            {m.name}
          </button>
        );
      })}
    </div>
  );
}

/** The lines under a slot: rule breaks and "can't" in red, "rather not" in amber (SU10). */
function Conflicts({
  check,
  slotNo,
  nameOf,
}: {
  check: PlanCheck;
  slotNo: number;
  nameOf: (userId: number) => string;
}) {
  const broken = check.warnings.filter((w) => w.slots.includes(slotNo));
  const soft = check.notes.filter((n) => n.slotNo === slotNo);
  if (broken.length === 0 && soft.length === 0) return null;
  return (
    <ul class="m-0 flex list-none flex-col gap-0.5 p-0 text-xs">
      {broken.map((w) => (
        <li key={`${w.rule}:${w.userId}`} class="text-danger-500">
          {w.rule === 'availability'
            ? `${nameOf(w.userId)} can’t make this slot.`
            : `${nameOf(w.userId)}: ${RULE_NAMES[w.rule]}.`}
        </li>
      ))}
      {soft.map((n) => (
        <li key={`${n.role}:${n.userId}`} class="text-warning-500">
          {nameOf(n.userId)} would rather not {n.role === 'driver' ? 'drive' : 'spot'} this slot.
        </li>
      ))}
    </ul>
  );
}

/**
 * What happened in a slot once the race runs (Docs/Specs/schedule-actuals.md §3): who drove its running period, how
 * many laps, who spotted, and whether it differs from the plan or telemetry went missing during it. A value set by hand
 * says so (Docs/Specs/schedule-corrections.md §3).
 */
function ActualLine({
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
          class={`${KEY} ml-auto`}
          onClick={() => onCorrect(period.stintNos[0]!)}
        >
          Correct
        </button>
      )}
    </div>
  );
}
