import type { ExploreModel } from '@/models/explore-query.model';

/** "● Live · updated 20:14:03", or that the last refetch failed (Docs/Specs/live-session-charts.md §4). */
export function LivePill({ model }: { model: ExploreModel }) {
  const at = model.updatedAt.value;
  const time =
    at === null
      ? ''
      : new Date(at).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
  if (model.refreshFailed.value) {
    return (
      <span role="status" class="text-xs text-warning-500">
        Couldn't refresh · last updated {time}
      </span>
    );
  }
  return (
    <span role="status" class="flex items-center gap-1.5 text-xs text-text-muted">
      <span aria-hidden="true" class="text-success-500">
        ●
      </span>
      Live<span class="hidden sm:inline"> · updated {time}</span>
    </span>
  );
}
