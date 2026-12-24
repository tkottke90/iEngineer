import type {
  ActualIncident,
  ActualStop,
  ActualStopKind,
  ScheduleActuals,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { TOUCH_KEY } from '@/components/camera/camera-controls';
import { Modal } from '@/components/dialog';
import type { Outcome } from '@/models/overlay-list.model';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { manualText } from './correct-drawer';
import { Panel } from './setup-panels';
import { clock } from './schedule.utils';

// What happened in the race (Docs/Specs/schedule-actuals.md §3): laps per driver (T3), every pit stop with its kind
// (RT1, RT6), incidents (RT10) and telemetry gaps (T9). A stop under way counts up from the page's own clock. Until the
// race is completed, tapping a stop corrects its kind (Docs/Specs/schedule-corrections.md §3).

/** What the stop dialog corrects through: the page's model, given only while corrections are allowed. */
export type StopCorrections = Pick<ScheduleSetup, 'correct' | 'uncorrect'>;

/** `5:07`, or `1:02:30` past an hour. */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

/**
 * A stop's tag: `Stop`, `Tow`, `Driver change · Tom → Ben`, `Repair · confirmed`, with the repair time left when known, and
 * `manual` when corrected by hand.
 */
export function stopTag(stop: ActualStop): string {
  const parts: string[] = [];
  if (stop.kind === 'driver_change') {
    parts.push(
      `Driver change · ${stop.change?.from?.name ?? 'unknown'} → ${stop.change?.to?.name ?? 'unknown'}`,
    );
  }
  if (stop.repair) {
    parts.push(`Repair · ${stop.repair.certainty}`);
    if (stop.repair.leftS !== null && stop.repair.leftS > 0) {
      parts.push(`${durationText(stop.repair.leftS)} repair left`);
    }
  }
  if (stop.kind === 'tow' && parts.length === 0) parts.push('Tow');
  if (parts.length === 0) parts.push('Stop');
  if (stop.manual) parts.push('manual');
  return parts.join(' · ');
}

export function RacePanel({
  actuals,
  corrections,
}: {
  actuals: ScheduleActuals;
  corrections?: StopCorrections;
}) {
  const open = actuals.stops.find((s) => s.exitedAt === null);
  // Seconds since the actuals were fetched, so the stop under way keeps counting between fetches.
  const ticked = useSignal(0);
  useEffect(() => {
    ticked.value = 0;
    if (!open) return;
    const timer = setInterval(() => (ticked.value += 1), 1000);
    return () => clearInterval(timer);
  }, [actuals, open, ticked]);
  const stops = [...actuals.stops].reverse();
  const correcting = useSignal<string | null>(null);
  const corrected = actuals.stops.find((s) => s.enteredAt === correcting.value);

  return (
    <Panel title="Race">
      <section aria-label="Laps per driver" class="flex flex-col gap-1">
        <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">Laps</h3>
        {actuals.lapsByDriver.length === 0 ? (
          <p class="m-0 text-sm text-text-muted">No laps yet.</p>
        ) : (
          <ul class="m-0 flex list-none flex-col gap-0.5 p-0 text-sm">
            {actuals.lapsByDriver.map((l) => (
              <li key={l.driver.name} class="flex justify-between gap-2">
                <span>{l.driver.name}</span>
                <span>{l.laps}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Pit stops" class="flex flex-col gap-1">
        <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">Pit stops</h3>
        {stops.length === 0 ? (
          <p class="m-0 text-sm text-text-muted">No stops yet.</p>
        ) : (
          <ul class="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
            {stops.map((s) => (
              <li key={s.enteredAt}>
                <StopLine
                  stop={s}
                  ticked={ticked.value}
                  onTap={corrections ? () => (correcting.value = s.enteredAt) : undefined}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      {actuals.incidents.length > 0 && (
        <section aria-label="Incidents" class="flex flex-col gap-1">
          <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">Incidents</h3>
          <ul class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {actuals.incidents.map((i) => (
              <li key={i.startedAt}>
                {incidentText(i)} · {clock(i.startedAt)} · {durationText(i.costS)}
                {i.endedAt === null && <strong class="text-brand-500"> · running</strong>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {actuals.gaps.length > 0 && (
        <section aria-label="Telemetry gaps" class="flex flex-col gap-1">
          <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">Gaps</h3>
          <ul class="m-0 flex list-none flex-col gap-1 p-0 text-sm text-warning-500">
            {actuals.gaps.map((g) => (
              <li key={g.from}>
                Telemetry gap {clock(g.from)}–{clock(g.to)} ({durationText(g.durationS)})
              </li>
            ))}
          </ul>
        </section>
      )}
      {corrections && corrected && (
        <StopDialog
          stop={corrected}
          corrections={corrections}
          onClose={() => (correcting.value = null)}
        />
      )}
    </Panel>
  );
}

function StopLine({
  stop,
  ticked,
  onTap,
}: {
  stop: ActualStop;
  ticked: number;
  onTap?: () => void;
}) {
  const body = (
    <>
      <span>
        {stop.lap !== null && `Lap ${stop.lap} · `}
        {clock(stop.enteredAt)} ·{' '}
        {durationText(stop.durationS + (stop.exitedAt === null ? ticked : 0))}
        {stop.exitedAt === null && <strong class="text-brand-500"> · in the pits</strong>}
      </span>
      <span class={`text-xs ${stop.repair ? 'text-warning-500' : 'text-text-muted'}`}>
        {stopTag(stop)}
      </span>
    </>
  );
  if (!onTap) return <div class="flex flex-col">{body}</div>;
  return (
    <button
      type="button"
      title="Correct this stop"
      class="flex min-h-10 w-full cursor-pointer flex-col items-start rounded-theme-sm border-0 bg-transparent p-0 text-left md:min-h-0 text-text hover:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-brand-500"
      onClick={onTap}
    >
      {body}
    </button>
  );
}

/** What an incident was: `Contact`, `Tow (confirmed)`, `Tow (probable)` or `Repair`, with ` and repair` after one. */
export function incidentText(i: ActualIncident): string {
  const what =
    i.trigger === 'contact'
      ? 'Contact'
      : i.trigger === 'tow'
        ? `Tow (${i.tow?.confirmed ? 'confirmed' : 'probable'})`
        : 'Repair';
  return i.repair && i.trigger !== 'repair' ? `${what} and repair` : what;
}

const KIND_LABELS: Record<ActualStopKind, string> = {
  ordinary: 'Ordinary',
  driver_change: 'Driver change',
  repair: 'Repair',
  tow: 'Tow',
};

/** Corrects one stop by hand (RT8): its kind, or that it was not a repair. */
export function StopDialog({
  stop,
  corrections,
  onClose,
}: {
  stop: ActualStop;
  corrections: StopCorrections;
  onClose: () => void;
}) {
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  const key = stop.enteredAt;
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
  return (
    <Modal title={`Stop at ${clock(stop.enteredAt)}`} onClose={onClose}>
      <fieldset disabled={pending.value} class="m-0 flex flex-col gap-3 border-0 p-0">
        <div role="group" aria-label="Kind" class="flex flex-wrap gap-2">
          {(Object.keys(KIND_LABELS) as ActualStopKind[]).map((kind) => (
            <button
              key={kind}
              type="button"
              class={TOUCH_KEY}
              aria-pressed={stop.kind === kind}
              onClick={() =>
                void run([
                  () => corrections.correct({ target: 'stop', key, field: 'kind', value: kind }),
                ])
              }
            >
              {KIND_LABELS[kind]}
            </button>
          ))}
        </div>
        {stop.repair && (
          <button
            type="button"
            class={TOUCH_KEY}
            onClick={() =>
              void run([
                () => corrections.correct({ target: 'stop', key, field: 'repair', value: false }),
              ])
            }
          >
            Not a repair
          </button>
        )}
        {stop.manual && (
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="text-brand-500">{manualText(stop.manual)}</span>
            <button
              type="button"
              class={TOUCH_KEY}
              onClick={() =>
                void run(
                  (['kind', 'repair'] as const).map(
                    (field) => () => corrections.uncorrect({ target: 'stop', key, field }),
                  ),
                )
              }
            >
              Back to telemetry
            </button>
          </div>
        )}
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error.value}
          </p>
        )}
        <div class="flex justify-end">
          <button type="button" class={TOUCH_KEY} onClick={onClose}>
            Done
          </button>
        </div>
      </fieldset>
    </Modal>
  );
}
