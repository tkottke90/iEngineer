import {
  POSITION_ROLES,
  type PlanCheck,
  type PositionRole,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { CorrectDrawer } from './correct-drawer';
import { Panel } from './setup-panels';
import { RULE_NAMES, schedulePath, slotTimeText } from './schedule.utils';
import { alertText } from './alerts.utils';
import { ActualLine, PinToggle, PositionChips } from './slot-actions';

// The signup list (Docs/Specs/schedule-signup.md §4; mockup schedule-setup.html): every slot's driver and spotter
// positions, one chip per member. Tapping a name sets it; tapping the name already set clears it (SU1–SU3).

type Filter = 'all' | 'open' | 'mine';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'mine', label: 'Mine' },
];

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
                } ${mine ? 'bg-brand-500/10' : ''} ${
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
                    <PinToggle
                      slotNo={slot.n}
                      pinned={pinned}
                      class="ml-auto"
                      onToggle={() => void setup.setPin(slot.n, !pinned)}
                    />
                  )}
                </div>
                <div class="mt-2 grid gap-4 md:mt-0 md:grid-cols-2 md:gap-2">
                  {POSITION_ROLES.map((role) => (
                    <PositionChips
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
                {alertText(setup.alerts.value, slot.n) && (
                  <p class="m-0 text-xs text-text-muted">{alertText(setup.alerts.value, slot.n)}</p>
                )}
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
