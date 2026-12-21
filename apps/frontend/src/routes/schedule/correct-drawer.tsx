import type {
  ActualPeriod,
  ManualMark,
  ScheduleCorrectionKey,
  ScheduleCorrectionRequest,
  ScheduleDetail,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { INPUT, TOUCH_KEY } from '@/components/camera/camera-controls';
import { Field } from '@/components/dialog';
import { Drawer } from '@/components/drawer';
import type { Outcome } from '@/models/overlay-list.model';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { clock, fromLocalInput, toLocalInput } from './schedule.utils';

// Correcting a slot's record by hand (Docs/Specs/schedule-corrections.md §3): its driver, spotter and slot, and each
// stint's times. Each field saves on its own; a corrected one says who set it and can go back to telemetry.

/** `manual · Ben, 14:05`. */
export const manualText = (mark: ManualMark) => `manual · ${mark.by}, ${clock(mark.at)}`;

/**
 * The drawer follows a stint, not a slot: a correction can move the period to another slot, or regroup it.
 */
export function CorrectDrawer({
  setup,
  d,
  stintNo,
  onClose,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  stintNo: number;
  onClose: () => void;
}) {
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  const period = setup.actuals.value?.periods.find((p) => p.stintNos.includes(stintNo));
  const slotCount = setup.check.value?.slots.length ?? 0;

  const run = async (writes: (() => Promise<Outcome<unknown>>)[]) => {
    if (pending.value) return;
    pending.value = true;
    error.value = null;
    for (const write of writes) {
      const outcome = await write();
      if (!outcome.ok) {
        error.value = outcome.message;
        break;
      }
    }
    pending.value = false;
  };
  const set = (body: ScheduleCorrectionRequest) => run([() => setup.correct(body)]);
  const unset = (key: ScheduleCorrectionKey) => run([() => setup.uncorrect(key)]);

  const footer = (
    <button type="button" class={TOUCH_KEY} onClick={onClose}>
      Done
    </button>
  );
  if (!period) {
    return (
      <Drawer title="Correct" onClose={onClose} footer={footer}>
        <p class="m-0 text-sm text-text-muted">This stint is no longer in the record.</p>
      </Drawer>
    );
  }

  const first = String(period.stintNos[0]);
  const driverKey = (no: number): ScheduleCorrectionKey => ({
    target: 'stint',
    key: String(no),
    field: 'driver',
  });
  const memberOptions = d.members.map((m) => (
    <option key={m.userId} value={m.userId}>
      {m.name}
    </option>
  ));

  return (
    <Drawer title={`Correct slot ${period.slotNo}`} onClose={onClose} footer={footer}>
      <fieldset disabled={pending.value} class="m-0 flex flex-col gap-4 border-0 p-0">
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error.value}
          </p>
        )}
        <Corrected
          mark={period.manual.driver}
          back="Back to telemetry"
          // The period's driver is every one of its stints' driver.
          onBack={() => run(period.stintNos.map((no) => () => setup.uncorrect(driverKey(no))))}
        >
          <Field label="Driver">
            <select
              class={INPUT}
              value={period.manual.driver ? String(period.driver?.userId ?? '') : ''}
              onChange={(e) => {
                const value = e.currentTarget.value;
                void run(
                  period.stintNos.map((no) =>
                    value === ''
                      ? () => setup.uncorrect(driverKey(no))
                      : () => setup.correct({ ...driverKey(no), value: Number(value) }),
                  ),
                );
              }}
            >
              <option value="">As recorded{period.driver ? ` (${period.driver.name})` : ''}</option>
              {memberOptions}
            </select>
          </Field>
        </Corrected>
        <Corrected
          mark={period.spotter.manual ?? undefined}
          back="Back to the plan"
          onBack={() => unset({ target: 'period', key: first, field: 'spotter' })}
        >
          <Field label="Spotter">
            <select
              class={INPUT}
              value={String(period.spotter.driver?.userId ?? '')}
              onChange={(e) =>
                void set({
                  target: 'period',
                  key: first,
                  field: 'spotter',
                  value: Number(e.currentTarget.value),
                })
              }
            >
              {!period.spotter.driver && <option value="">Not set</option>}
              {memberOptions}
            </select>
          </Field>
        </Corrected>
        <Corrected
          mark={period.manual.slot}
          back="Back to telemetry"
          onBack={() => unset({ target: 'stint', key: first, field: 'slot' })}
        >
          <Field label={`Slot (1–${slotCount})`}>
            <input
              class={INPUT}
              type="number"
              min={1}
              max={slotCount}
              value={period.slotNo}
              onChange={(e) => {
                const value = Number(e.currentTarget.value);
                if (!Number.isInteger(value) || value < 1 || value > slotCount) return;
                if (value !== period.slotNo) {
                  void set({ target: 'stint', key: first, field: 'slot', value });
                }
              }}
            />
          </Field>
        </Corrected>
        {period.stints.map((stint) => (
          <section
            key={stint.no}
            aria-label={`Stint ${stint.no}`}
            class="flex flex-col gap-2 border-t border-border pt-3"
          >
            <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">
              Stint {stint.no}
            </h3>
            {(['start', 'end'] as const).map((field) => {
              const at = field === 'start' ? stint.startedAt : stint.endedAt;
              const key = { target: 'stint', key: String(stint.no), field } as const;
              return (
                <Corrected
                  key={field}
                  mark={stint.manual[field]}
                  back="Back to telemetry"
                  onBack={() => unset(key)}
                >
                  <Field label={field === 'start' ? 'Started' : 'Ended'}>
                    <input
                      class={INPUT}
                      type="datetime-local"
                      value={toLocalInput(at)}
                      onChange={(e) => {
                        const value = fromLocalInput(e.currentTarget.value);
                        if (value !== null && value !== at) void set({ ...key, value });
                      }}
                    />
                  </Field>
                </Corrected>
              );
            })}
          </section>
        ))}
      </fieldset>
    </Drawer>
  );
}

/** A field, and once it is corrected, who did it and the way back. */
function Corrected({
  mark,
  back,
  onBack,
  children,
}: {
  mark: ManualMark | undefined;
  back: string;
  onBack: () => void;
  children: ComponentChildren;
}) {
  return (
    <div class="flex flex-col gap-1">
      {children}
      {mark && (
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="text-brand-500">{manualText(mark)}</span>
          <button type="button" class={TOUCH_KEY} onClick={onBack}>
            {back}
          </button>
        </div>
      )}
    </div>
  );
}

/** The period's spotter, for the signup line: `Spotter: Ben (as planned)`. */
export function spotterText(period: Pick<ActualPeriod, 'spotter'>): string {
  const { driver, manual } = period.spotter;
  if (!driver) return 'Spotter not set';
  return `Spotter: ${driver.name} (${manual ? 'manual' : 'as planned'})`;
}
