import type { ScheduleChangeGroup, ScheduleForecast } from '@iracing-engineer/types';
import { Panel } from '@/routes/schedule/setup-panels';
import { clock, groupText, isSystemGroup, schedulePath } from '@/routes/schedule/schedule.utils';

// The team's laps against the fair share (Docs/Specs/schedule-live-view.md §2.6, T4) and the newest changes (§2.7).

export function TeamTotals({
  forecast,
  after,
}: {
  forecast: ScheduleForecast | null;
  /** While previewing a way to adjust: each driver's projected laps with it (A13). */
  after?: ReadonlyMap<number, number>;
}) {
  const drivers = forecast?.fairShare.drivers ?? [];
  const fair = forecast?.fairShare.value ?? null;
  return (
    <Panel title="Team totals">
      {drivers.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">No laps yet.</p>
      ) : (
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs tracking-widest text-text-muted uppercase">
              <th class="font-bold">Driver</th>
              <th class="text-right font-bold">Laps</th>
              <th class="text-right font-bold">Needed</th>
              <th class="text-right font-bold">Proj / fair</th>
            </tr>
          </thead>
          <tbody>
            {drivers.map((x) => (
              <tr key={x.userId ?? x.name}>
                <td>
                  {x.name}
                  {x.optedOut && <span class="text-xs text-text-muted"> · opted out</span>}
                </td>
                <td class="text-right">{x.lapsNow}</td>
                <td class="text-right">{x.optedOut ? '–' : x.needed}</td>
                <td class={`text-right ${x.warning ? 'text-warning-500' : ''}`}>
                  {x.warning && <span title="Below the fair share at this rate">⚠ </span>}
                  {x.projected}
                  {after && x.userId !== null && after.has(x.userId) && (
                    <> → {after.get(x.userId)}</>
                  )}{' '}
                  / {x.optedOut || fair === null ? '–' : fair}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

const SHOWN = 5;

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function RecentChanges({
  id,
  groups,
}: {
  id: number;
  groups: readonly ScheduleChangeGroup[];
}) {
  const shown = groups.slice(0, SHOWN);
  return (
    <Panel
      title="Changes"
      action={
        <a class="text-xs text-brand-500" href={`${schedulePath(id)}#history`}>
          All history
        </a>
      }
    >
      {shown.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">No changes yet.</p>
      ) : (
        <ul aria-label="Changes" class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {shown.map((g) => (
            <li key={g.id}>
              <span class="text-text-muted">{clock(g.at)}</span>{' '}
              {isSystemGroup(g) ? (
                sentenceCase(groupText(g))
              ) : (
                <>
                  <strong>{g.by ?? 'Someone'}</strong> {groupText(g)}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
