import type { ScheduleDetail, ScheduleForecast } from '@iracing-engineer/types';
import { StatusTag } from '@/components/layout/status-tags';
import { clock, lapTimeText } from '@/routes/schedule/schedule.utils';
import { Nowrap } from './member-chip';
import { countdownText, driftText, hmsText } from './schedule-view.utils';

// Where the race stands (Docs/Specs/schedule-live-view.md §2.1, X3): on or off plan and by how much, the time left
// beside the race clock and the viewer's local time, and the laps the team is heading for.

export function RaceStrip({
  d,
  forecast,
  stale,
  now,
}: {
  d: ScheduleDetail;
  forecast: ScheduleForecast | null;
  stale: boolean;
  now: number;
}) {
  return (
    <section
      aria-label="Race state"
      class="ht-plate flex flex-wrap items-center gap-x-6 gap-y-2 p-4 text-sm"
    >
      {forecast ? <Standing d={d} f={forecast} now={now} /> : <span>No forecast yet.</span>}
      <span class="text-text-muted">{clock(new Date(now).toISOString())} local</span>
      {stale && <span class="text-warning-500">Forecast may be out of date.</span>}
    </section>
  );
}

function Standing({ d, f, now }: { d: ScheduleDetail; f: ScheduleForecast; now: number }) {
  const start = Date.parse(f.raceStart);
  const end = Date.parse(f.raceEnd.at);
  const laps = (
    <span>
      <Nowrap>~{f.projectedLaps} laps</Nowrap>
      {f.lapTime.workingMs !== null && (
        <span class="text-text-muted">
          {' '}
          ·{' '}
          <Nowrap>
            {lapTimeText(f.lapTime.workingMs)} {f.lapTime.source}
          </Nowrap>
        </span>
      )}
    </span>
  );
  if (d.status === 'completed') {
    return (
      <>
        <StatusTag state="off">Race ended</StatusTag>
        <span>Race clock {hmsText(end - start)}</span>
        {laps}
      </>
    );
  }
  if (f.basis === 'plan') {
    return (
      <>
        <StatusTag state="off">Waiting for the race</StatusTag>
        <span>
          <Nowrap>Starts {clock(f.raceStart)}</Nowrap> ·{' '}
          <Nowrap>{countdownText(f.raceStart, now)}</Nowrap>
        </span>
        {laps}
      </>
    );
  }
  const off = f.plan.state === 'off';
  const drift = driftText(f.plan.driftMin);
  return (
    <>
      <StatusTag state={off ? 'alert' : 'on'}>{off ? 'Off plan' : 'On plan'}</StatusTag>
      {drift && <strong>{drift}</strong>}
      <span>
        <Nowrap>{hmsText(end - now)} left</Nowrap> ·{' '}
        <Nowrap>race clock {hmsText(Math.min(now, end) - start)}</Nowrap>
      </span>
      {laps}
    </>
  );
}
