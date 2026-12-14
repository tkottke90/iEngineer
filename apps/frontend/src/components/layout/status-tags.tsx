import type { ComponentChildren } from 'preact';
import { statusSummary, type Status, type TagState } from '@/dashboard/status';
import { cn } from '@/utilities/cn';

export function StatusTag({ state, children }: { state: TagState; children: ComponentChildren }) {
  return (
    <span class="ht-tag" data-state={state}>
      {children}
    </span>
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
export function StatusSummary({ statuses, class: className }: { statuses: Status[]; class?: string }) {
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
