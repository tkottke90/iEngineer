import { useComputed, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { LiveScope } from '@iracing-engineer/types';
import {
  connectionState,
  liveState,
  statusSummary,
  viewedCarLabel,
  type Status,
  type TagState,
} from '@/dashboard/status';
import type { DashboardSnapshot } from '@/models/live-state.model';
import { socket } from '@/services/socket';
import { cn } from '@/utilities/cn';

const LIVE_LABEL = { on: 'Live', alert: 'Stale', off: 'Idle' } as const;

export function StatusTag({
  state,
  children,
}: {
  state: TagState | ReadonlySignal<TagState>;
  children: ComponentChildren;
}) {
  return (
    <span class="ht-tag" data-state={state}>
      {children}
    </span>
  );
}

/**
 * Whether the telemetry is live, or why the page cannot tell, and which car the page shows when it is not the player's.
 * Renders once; its text and state follow the feed.
 */
export function LiveTag({
  dashboard,
  scope = socket.scope,
}: {
  dashboard: ReadonlySignal<DashboardSnapshot>;
  scope?: ReadonlySignal<LiveScope | null>;
}) {
  const car = useComputed(() => viewedCarLabel(scope.value, dashboard.value.data));
  const tag = useComputed(() => {
    const snapshot = dashboard.value;
    const connection = connectionState(snapshot);
    if (connection) return connection;
    const live = snapshot.data ? liveState(snapshot.data) : 'off';
    return { state: live, label: LIVE_LABEL[live] };
  });
  const state = useComputed(() => tag.value.state);
  const label = useComputed(() => tag.value.label);
  return (
    <>
      <StatusTag state={state}>{label}</StatusTag>
      {car.value && <StatusTag state="off">{car}</StatusTag>}
    </>
  );
}

export function StatusTags({ statuses, class: className }: { statuses: Status[]; class?: string }) {
  return (
    <ul aria-label="Connection status" class={cn('flex items-center gap-4', className)}>
      {statuses.map((s) => (
        <li key={s.key}>
          <StatusTag state={s.state}>{s.label}</StatusTag>
        </li>
      ))}
    </ul>
  );
}

const POPOVER_ID = 'status-details';

/** One tag summing up the five; it opens a native popover listing them. */
export function StatusSummary({
  statuses,
  class: className,
}: {
  statuses: Status[];
  class?: string;
}) {
  const summary = statusSummary(statuses);
  return (
    <div class={className}>
      <button
        type="button"
        popovertarget={POPOVER_ID}
        aria-label={`Connection status: ${summary.text}. Show details`}
        class="cursor-pointer rounded-theme-sm px-1 py-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <StatusTag state={summary.state}>{summary.text}</StatusTag>
      </button>
      <div
        id={POPOVER_ID}
        popover="auto"
        class="ht-plate inset-auto top-16 right-3 m-0 min-w-48 bg-transparent px-5 py-4 text-text"
      >
        <h2 class="ht-plate-title mb-3">Status</h2>
        <StatusTags statuses={statuses} class="flex-col items-start gap-2.5" />
      </div>
    </div>
  );
}
