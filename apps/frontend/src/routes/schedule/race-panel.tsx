import type { ActualStop, ScheduleActuals } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { Panel } from './setup-panels';
import { clock } from './schedule.utils';

// What happened in the race (Docs/Specs/schedule-actuals.md §3): laps per driver (T3), every pit stop with its kind
// (RT1, RT6), incidents (RT10) and telemetry gaps (T9). A stop under way counts up from the page's own clock.

/** `5:07`, or `1:02:30` past an hour. */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

/** A stop's tag: `Stop`, `Driver change · Tom → Ben`, `Repair · confirmed`, with the repair time left when known. */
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
  return parts.length > 0 ? parts.join(' · ') : 'Stop';
}

export function RacePanel({ actuals }: { actuals: ScheduleActuals }) {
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
              <li key={s.enteredAt} class="flex flex-col">
                <span>
                  {s.lap !== null && `Lap ${s.lap} · `}
                  {clock(s.enteredAt)} ·{' '}
                  {durationText(s.durationS + (s.exitedAt === null ? ticked.value : 0))}
                  {s.exitedAt === null && <strong class="text-brand-500"> · in the pits</strong>}
                </span>
                <span class={`text-xs ${s.repair ? 'text-warning-500' : 'text-text-muted'}`}>
                  {stopTag(s)}
                </span>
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
                Tow ({i.tow.confirmed ? 'confirmed' : 'probable'}){i.stopEnteredAt && ' and repair'}{' '}
                · {clock(i.startedAt)} · {durationText(i.durationS)}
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
    </Panel>
  );
}
