import type { ScheduleActuals, ScheduleDetail, ScheduleForecast } from '@iracing-engineer/types';
import { Panel } from '@/routes/schedule/setup-panels';
import { durationText } from '@/routes/schedule/race-panel';
import { clock } from '@/routes/schedule/schedule.utils';
import { MemberName, Nowrap } from './member-chip';
import { countdownText, diffText, plannedEndOf } from './schedule-view.utils';

// Who is in the car and who is next (Docs/Specs/schedule-live-view.md §2.2, M1, F1).

export function NowNext({
  d,
  forecast,
  actuals,
  now,
}: {
  d: ScheduleDetail;
  forecast: ScheduleForecast | null;
  actuals: ScheduleActuals | null;
  now: number;
}) {
  return (
    <div class="grid gap-4 sm:grid-cols-2">
      <Panel title="Now">
        {forecast ? (
          <Now d={d} f={forecast} actuals={actuals} now={now} />
        ) : (
          <p class="m-0 text-sm text-text-muted">No forecast yet.</p>
        )}
      </Panel>
      <Panel title="Next">
        {forecast ? (
          <Next d={d} f={forecast} now={now} />
        ) : (
          <p class="m-0 text-sm text-text-muted">No forecast yet.</p>
        )}
      </Panel>
    </div>
  );
}

function Now({
  d,
  f,
  actuals,
  now,
}: {
  d: ScheduleDetail;
  f: ScheduleForecast;
  actuals: ScheduleActuals | null;
  now: number;
}) {
  const running = f.slots.find((s) => s.state === 'running');
  if (!running) {
    return (
      <p class="m-0 text-sm text-text-muted">
        {f.basis === 'plan' ? 'The race has not started.' : 'No stint under way.'}
      </p>
    );
  }
  const driver = actuals?.currentDriver ?? null;
  const period = actuals?.periods.find((p) => p.running);
  const stop = actuals?.stops.find((s) => s.exitedAt === null);
  const plannedEnd = plannedEndOf(d, running.slotNo);
  const endDiff =
    plannedEnd === null
      ? null
      : Math.round((Date.parse(running.end) - Date.parse(plannedEnd)) / 60_000);
  return (
    <div class="flex flex-col gap-2 text-sm">
      <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
        Slot {running.slotNo}
      </span>
      {driver === 'unconfirmed' ? (
        <span>Nobody confirmed in the car</span>
      ) : driver ? (
        <MemberName d={d} userId={driver.userId} fallback={driver.name} />
      ) : (
        <MemberName d={d} userId={running.driverId} />
      )}
      <span>
        <span class="text-text-muted">Spotter </span>
        <MemberName d={d} userId={running.spotterId} />
      </span>
      {period && <span>{period.laps} laps in this stint</span>}
      <span>
        <Nowrap>Hands over {clock(running.end)}</Nowrap>
        {endDiff !== null && <span class="text-text-muted"> · {diffText(endDiff)} vs plan</span>}
      </span>
      {stop && (
        <span class="font-bold text-warning-500">
          In the pits · {durationText((now - Date.parse(stop.enteredAt)) / 1000)}
        </span>
      )}
    </div>
  );
}

function Next({ d, f, now }: { d: ScheduleDetail; f: ScheduleForecast; now: number }) {
  const turn = f.nextTurn;
  if (!turn) return <p class="m-0 text-sm text-text-muted">No more turns.</p>;
  const slot = f.slots.find((s) => s.slotNo === turn.slotNo);
  return (
    <div class="flex flex-col gap-2 text-sm">
      <span class="text-xs font-bold tracking-widest text-text-muted uppercase">
        Slot {turn.slotNo}
      </span>
      <MemberName d={d} userId={turn.driverId} />
      <span>
        <span class="text-text-muted">Spotter </span>
        <MemberName d={d} userId={slot?.spotterId ?? null} />
      </span>
      <span>
        <Nowrap>Starts {clock(turn.start)}</Nowrap> ·{' '}
        <Nowrap>{countdownText(turn.start, now)}</Nowrap>
      </span>
      {slot?.plannedStart && slot.diffMin !== null && slot.diffMin !== 0 && (
        <span class="text-text-muted">
          <Nowrap>
            Planned {clock(slot.plannedStart)} ({diffText(slot.diffMin)})
          </Nowrap>
        </span>
      )}
    </div>
  );
}
