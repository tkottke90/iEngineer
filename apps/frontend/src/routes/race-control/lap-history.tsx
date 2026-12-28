import type {
  EarlierSessionLaps,
  LapRecord,
  LiveScope,
  SessionLap,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { useComputed, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { LapHistoryModel } from '@/models/lap-history.model';
import { cn } from '@/utilities/cn';
import { useStableComputed } from '@/utilities/signals';
import { formatLapTime, UNKNOWN } from './driver-view.utils';
import {
  countedLabel,
  formatLitres,
  groupByStint,
  mergeLaps,
  noteOf,
  stintAverages,
  trendText,
  type LapGroup,
} from './lap-history.utils';

interface LapHistoryProps {
  model: LapHistoryModel;
  strategy: ReadonlySignal<StrategySnapshot | null>;
  scope: ReadonlySignal<LiveScope | null>;
}

const NO_LAPS: LapRecord[] = [];

/** Our car's laps by stint, newest first (Docs/Specs/race-control-lap-history.md §3). */
export function LapHistory({ model, strategy, scope }: LapHistoryProps) {
  // The push carries the last 20 laps several times a second; they change once a lap, so keep the same array until then.
  const live = useStableComputed(() => {
    const s = strategy.value;
    return s && s.sessionKey === scope.value?.sessionKey ? s.laps : NO_LAPS;
  });
  const groups = useComputed(() => {
    if (model.status.value === 'not-yours') return [];
    const fetched = model.fetched.value;
    return groupByStint(fetched?.stints ?? [], mergeLaps(fetched?.laps ?? [], live.value));
  });
  const hasCar = useComputed(() => scope.value !== null && scope.value.carIdx !== null);

  const status = model.status.value;
  if (!hasCar.value) return <Message>Follow your car to see its laps.</Message>;
  if (status === 'not-yours') return <Message>Laps are shown for your car.</Message>;

  const failed = status === 'error';
  if (groups.value.length === 0) {
    return (
      <div class="flex flex-col gap-3">
        <Message>
          {failed
            ? 'Older laps unavailable, retrying.'
            : status === 'ready'
              ? 'No completed laps yet.'
              : 'Loading laps…'}
        </Message>
        <Earlier model={model} />
      </div>
    );
  }

  return (
    <div class="mt-3 flex flex-col gap-3">
      <Summary strategy={strategy} />
      {failed && <p class="m-0 text-xs text-warning-500">Older laps unavailable, retrying.</p>}
      <Stints model={model} groups={groups} />
      <Earlier model={model} />
    </div>
  );
}

/** The event's earlier sessions, each closed until opened (Docs/Specs/race-control-earlier-laps.md). */
function Earlier({ model }: { model: LapHistoryModel }) {
  const open = model.earlierOpen.value;
  return (
    <>
      {model.earlierFailed.value && (
        <p class="m-0 text-xs text-warning-500">Earlier sessions unavailable, retrying.</p>
      )}
      {model.earlier.value.map((session) => {
        const key = session.sessionKey;
        const name = sessionTitle(session);
        const shown = open.get(key) ?? false;
        return (
          <Section
            key={key}
            open={shown}
            onToggle={(next) => model.toggleEarlier(key, next)}
            title={name}
            detail={`${session.laps.length} ${session.laps.length === 1 ? 'lap' : 'laps'}`}
          >
            <div class="mt-2 ml-3 flex flex-col gap-2">
              {groupByStint(session.stints, session.laps).map((group, index) => {
                const stint = `${key}#${group.stint?.stintNo ?? ''}`;
                return (
                  <StintGroup
                    key={stint}
                    group={group}
                    session={name}
                    open={open.get(stint) ?? index === 0}
                    onToggle={(next) => model.toggleEarlier(stint, next)}
                  />
                );
              })}
            </div>
          </Section>
        );
      })}
    </>
  );
}

function sessionTitle({ sessionType, sessionNum }: EarlierSessionLaps): string {
  return sessionType && sessionType.toLowerCase() !== 'unknown'
    ? sessionType
    : `Session ${sessionNum + 1}`;
}

function Summary({ strategy }: { strategy: ReadonlySignal<StrategySnapshot | null> }) {
  const text = useComputed(() => {
    const stats = strategy.value?.lapStats;
    if (!stats) return null;
    return (
      `Avg ${formatLapTime(stats.average)} · ${stats.validCount} clean ` +
      `${stats.validCount === 1 ? 'lap' : 'laps'} · Trend ${trendText(stats.trendPerLap)}`
    );
  });
  if (text.value === null) return null;
  return <p class="m-0 text-sm font-semibold tabular-nums">{text}</p>;
}

function Stints({ model, groups }: { model: LapHistoryModel; groups: ReadonlySignal<LapGroup[]> }) {
  const expanded = model.expanded.value;
  return (
    <>
      {groups.value.map((group, index) => {
        const no = group.stint?.stintNo ?? null;
        const open = expanded.get(no) ?? index === 0;
        return (
          <StintGroup
            key={no ?? 'all'}
            group={group}
            open={open}
            onToggle={(next) => model.toggle(no, next)}
          />
        );
      })}
    </>
  );
}

function StintGroup({
  group,
  session,
  open,
  onToggle,
}: {
  group: LapGroup;
  /** Names an earlier session's tables for screen readers. */
  session?: string;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const { stint, laps } = group;
  const averages = stintAverages(laps);
  const title = stint === null ? 'Laps' : stintTitle(stint);
  return (
    <Section
      open={open}
      onToggle={onToggle}
      title={title}
      detail={`avg ${formatLapTime(averages.lapTime)} · ${formatLitres(averages.fuelPerLap)} L/lap`}
    >
      {laps.length === 0 ? (
        <p class="mt-2 mb-0 text-xs text-text-muted">No completed laps yet.</p>
      ) : (
        <table class="mt-2 w-full text-sm tabular-nums">
          <caption class="sr-only">
            {session ? `${session}, ${title}` : title}: laps, newest first
          </caption>
          <thead>
            <tr class="text-left text-xs text-text-muted">
              <th scope="col" class="py-1 pr-2 font-semibold">
                Lap
              </th>
              <th scope="col" class="py-1 pr-2 font-semibold">
                Time
              </th>
              <th scope="col" class="py-1 pr-2 font-semibold">
                Fuel (L)
              </th>
              <th scope="col" class="py-1 font-semibold">
                Note
              </th>
            </tr>
          </thead>
          <tbody>
            {laps.map((lap) => (
              <LapRow key={lap.lap} lap={lap} />
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function Section({
  open,
  onToggle,
  title,
  detail,
  children,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  title: string;
  detail: string;
  children: ComponentChildren;
}) {
  return (
    <details
      open={open}
      class="border-t border-border-lo pt-2"
      onToggle={(e) => {
        // A nested section's toggle is its own.
        if (e.target !== e.currentTarget) return;
        // The browser also fires toggle when `open` is first set: record only a change the user made.
        const now = e.currentTarget.open;
        if (now !== open) onToggle(now);
      }}
    >
      <summary class="cursor-pointer text-sm font-semibold">
        {title}{' '}
        <span class="ml-1 text-xs font-normal whitespace-nowrap text-text-muted tabular-nums">
          {detail}
        </span>
      </summary>
      {children}
    </details>
  );
}

function LapRow({ lap }: { lap: SessionLap }) {
  return (
    <tr class="border-t border-border-lo align-top">
      <th scope="row" class="py-1 pr-2 text-left font-normal">
        {lap.lap}
        <span class="sr-only">, {countedLabel(lap)}</span>
      </th>
      <td class={cn('py-1 pr-2', !lap.validForPace && 'text-text-muted opacity-60')}>
        {formatLapTime(lap.lapTime)}
      </td>
      <td class={cn('py-1 pr-2', !lap.validForFuel && 'text-text-muted opacity-60')}>
        {lap.fuelUsed === null ? UNKNOWN : formatLitres(lap.fuelUsed)}
      </td>
      <td class="py-1 text-xs text-text-muted">{noteOf(lap)}</td>
    </tr>
  );
}

function stintTitle(stint: NonNullable<LapGroup['stint']>): string {
  const parts = [`Stint ${stint.stintNo}`];
  if (stint.driverName) parts.push(stint.driverName);
  if (stint.startLap !== null)
    parts.push(
      stint.endLap === null
        ? `from lap ${stint.startLap}`
        : `laps ${stint.startLap}–${stint.endLap}`,
    );
  return parts.join(' · ');
}

function Message({ children }: { children: ComponentChildren }) {
  return <p class="mt-3 mb-0 text-text-muted">{children}</p>;
}
