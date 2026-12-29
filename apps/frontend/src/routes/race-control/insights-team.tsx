import type { TeamDriver, TeamReport } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { LimitsDraft, TeamReportModel } from '@/models/team-report.model';
import { ApiError } from '@/services/api';
import { cn } from '@/utilities/cn';
import { formatLapTime } from './driver-view.utils';

// The Insights drawer's Team and Drivers tables (Docs/Specs/spotter-insights-views.md).

const UNKNOWN = '—';
export const TABLE = 'w-full border-collapse text-sm tabular-nums';
export const HEAD = 'text-left text-xs tracking-widest text-text-muted uppercase';
export const CELL = 'px-2 py-1';
export const NUMBER = 'px-2 py-1 text-right whitespace-nowrap';
const FIELD =
  'w-24 rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';
const KEY = 'ht-navkey cursor-pointer px-2.5 py-1 text-xs';

const share = (part: number, whole: number | null) =>
  whole ? `${Math.round((part / whole) * 100)}%` : UNKNOWN;
const known = (value: number | null) => (value === null ? UNKNOWN : String(value));

function fairShareCell(d: TeamDriver): string {
  if (d.needed === null) return UNKNOWN;
  if (d.optedOut) return 'opted out';
  return d.needed === 0 ? 'done' : `needs ${d.needed}`;
}

function penaltyText({ incidents }: TeamReport): { text: string; tone: string } {
  const { total, next, disqualified, limits } = incidents;
  const count = `Incidents ${total}x`;
  if (disqualified)
    return { text: `${count} · over the disqualification limit`, tone: 'text-danger-500' };
  if (!limits || !next) return { text: count, tone: '' };
  const what = next.kind === 'disqualification' ? 'disqualification' : 'drive-through';
  return {
    text: `${count} · ${what} at ${next.at}x (${next.toGo} to go)`,
    tone: next.warning ? 'text-warning-500' : '',
  };
}

export function TeamTab({ report, model }: { report: TeamReport; model: TeamReportModel }) {
  const { fairShare, incidents } = report;
  const penalty = penaltyText(report);
  return (
    <div class="flex flex-col gap-3">
      <p class="m-0 text-sm">
        Laps {known(report.laps)}
        {report.race && ` · projected ${known(report.projectedLaps)}`}
      </p>
      <p class={cn('m-0 text-sm', penalty.tone)}>{penalty.text}</p>
      {report.race && (
        <p class="m-0 text-sm text-text-muted">
          {fairShare
            ? `Fair share: ${fairShare.laps} laps each (${fairShare.driverCount} drivers, ${
                fairShare.source === 'schedule' ? 'from the schedule' : 'estimate from drivers seen'
              })`
            : 'Fair share: —'}
        </p>
      )}
      <div class="overflow-x-auto">
        <table class={TABLE} aria-label="Team contribution">
          <thead class={HEAD}>
            <tr>
              <th class={CELL}>Driver</th>
              <th class={NUMBER}>Laps</th>
              <th class={NUMBER}>Share</th>
              {report.race && <th class={CELL}>Fair share</th>}
              <th class={NUMBER}>Incidents</th>
              <th class={NUMBER}>Share</th>
            </tr>
          </thead>
          <tbody>
            {report.drivers.map((d) => (
              <tr key={d.driverId ?? d.name} class="border-t border-border-lo">
                <th scope="row" class={cn(CELL, 'text-left font-normal')}>
                  {d.name}
                </th>
                <td class={NUMBER}>{d.laps}</td>
                <td class={NUMBER}>{share(d.laps, report.laps)}</td>
                {report.race && (
                  <td class={cn(CELL, d.warning && 'font-bold text-danger-500')}>
                    {fairShareCell(d)}
                  </td>
                )}
                <td class={NUMBER}>{d.incidents}x</td>
                <td class={NUMBER}>{share(d.incidents, incidents.total)}</td>
              </tr>
            ))}
            {(report.unrecordedLaps > 0 || incidents.unassigned > 0) && (
              <tr class="border-t border-border-lo text-text-muted">
                <th scope="row" class={cn(CELL, 'text-left font-normal')}>
                  {incidents.unassigned > 0 && report.unrecordedLaps === 0
                    ? 'Unassigned'
                    : 'Unrecorded'}
                </th>
                <td class={NUMBER}>{report.unrecordedLaps}</td>
                <td class={NUMBER}>{share(report.unrecordedLaps, report.laps)}</td>
                {report.race && <td class={CELL} />}
                <td class={NUMBER}>{incidents.unassigned}x</td>
                <td class={NUMBER}>{share(incidents.unassigned, incidents.total)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {report.race && <LimitsForm report={report} model={model} />}
    </div>
  );
}

const FIELDS = [
  ['firstAt', 'First drive-through at'],
  ['everyN', 'Then every'],
  ['dqAt', 'Disqualification at'],
] as const;

function LimitsForm({ report, model }: { report: TeamReport; model: TeamReportModel }) {
  const open = useSignal(false);
  const draft = useSignal<Record<keyof LimitsDraft, string>>({ firstAt: '', everyN: '', dqAt: '' });
  const error = useSignal<string | null>(null);
  const saving = useSignal(false);

  const edit = () => {
    const limits = report.incidents.limits;
    const text = (n: number | null | undefined) => (n == null ? '' : String(n));
    draft.value = {
      firstAt: text(limits?.firstAt),
      everyN: text(limits?.everyN),
      dqAt: text(limits?.dqAt),
    };
    error.value = null;
    open.value = true;
  };

  const save = async (e: Event) => {
    e.preventDefault();
    const value = (s: string) => (s.trim() === '' ? null : Number(s));
    const limits = {
      firstAt: value(draft.value.firstAt),
      everyN: value(draft.value.everyN),
      dqAt: value(draft.value.dqAt),
    };
    const numbers = Object.values(limits).filter((n) => n !== null);
    if (numbers.some((n) => !Number.isInteger(n) || n < 1)) {
      error.value = 'Use whole numbers of 1 or more.';
      return;
    }
    if (limits.firstAt === null && numbers.length > 0) {
      error.value = 'Set the first drive-through, or clear every field to remove the limits.';
      return;
    }
    if (limits.dqAt !== null && limits.firstAt !== null && limits.dqAt <= limits.firstAt) {
      error.value = 'Disqualification must be above the first drive-through.';
      return;
    }
    saving.value = true;
    try {
      await model.saveLimits(limits);
      open.value = false;
    } catch (err) {
      error.value = (err instanceof ApiError && err.serverMessage) || "Couldn't save the limits.";
    } finally {
      saving.value = false;
    }
  };

  if (!open.value) {
    return (
      <button type="button" class={cn(KEY, 'self-start')} onClick={edit}>
        Drive-through limits
      </button>
    );
  }
  return (
    <form
      class="flex flex-col gap-2 text-sm"
      aria-label="Drive-through limits"
      onSubmit={save}
      noValidate
    >
      {FIELDS.map(([name, label]) => (
        <label key={name} class="flex items-center justify-between gap-2">
          {label}
          <input
            name={name}
            inputMode="numeric"
            class={FIELD}
            value={draft.value[name]}
            onInput={(e) => (draft.value = { ...draft.value, [name]: e.currentTarget.value })}
          />
        </label>
      ))}
      {error.value && (
        <p role="alert" class="m-0 text-danger-500">
          {error}
        </p>
      )}
      <div class="flex gap-2">
        <button type="submit" class={KEY} disabled={saving.value}>
          Save
        </button>
        <button type="button" class={KEY} onClick={() => (open.value = false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The lowest of a column among the drivers who have one; marks the best. */
function best(drivers: readonly TeamDriver[], of: (d: TeamDriver) => number | null): number | null {
  const values = drivers.map(of).filter((v) => v !== null);
  return values.length > 1 ? Math.min(...values) : null;
}

export function DriversTab({ report }: { report: TeamReport }) {
  const drivers = report.drivers.filter((d) => d.laps > 0 || d.stints.length > 0);
  const avg = best(drivers, (d) => d.avg);
  const spread = best(drivers, (d) => d.stddev);
  const lap = best(drivers, (d) => d.best);
  const mark = (value: number | null, lowest: number | null) =>
    cn(NUMBER, value !== null && value === lowest && 'font-bold text-brand-500');
  if (drivers.length === 0) return <p class="m-0 text-sm text-text-muted">No laps recorded yet</p>;
  return (
    <div class="overflow-x-auto">
      <table class={TABLE} aria-label="Driver performance">
        <thead class={HEAD}>
          <tr>
            <th class={CELL}>Driver</th>
            <th class={NUMBER}>Laps</th>
            <th class={NUMBER}>Avg</th>
            <th class={cn(NUMBER, 'normal-case')}>Spread (σ)</th>
            <th class={NUMBER}>Best</th>
            <th class={CELL}>Incidents per stint</th>
          </tr>
        </thead>
        <tbody>
          {drivers.map((d) => {
            const total = d.stints.reduce((a, b) => a + b, 0);
            return (
              <tr key={d.driverId ?? d.name} class="border-t border-border-lo">
                <th scope="row" class={cn(CELL, 'text-left font-normal')}>
                  {d.name}
                </th>
                <td class={NUMBER}>{d.laps}</td>
                <td class={mark(d.avg, avg)}>{formatLapTime(d.avg)}</td>
                <td class={mark(d.stddev, spread)}>
                  {d.stddev === null ? UNKNOWN : d.stddev.toFixed(2)}
                </td>
                <td class={mark(d.best, lap)}>{formatLapTime(d.best)}</td>
                <td class={CELL}>
                  {d.stints.length === 0
                    ? UNKNOWN
                    : `${(total / d.stints.length).toFixed(1)}x (${d.stints.join(' · ')})`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
