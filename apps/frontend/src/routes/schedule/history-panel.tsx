import type { ScheduleChangeGroup } from '@iracing-engineer/types';
import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { updatedLabel } from '@/routes/stream-control/overlays.utils';
import { groupText } from './schedule.utils';
import { Panel } from './setup-panels';

// The schedule's history (Docs/Specs/schedule-undo-live.md §3): one line per change group, newest first.

export function HistoryPanel({ setup }: { setup: ScheduleSetup }) {
  const now = Date.now();
  const groups = setup.groups.value;
  const timeOf = (groupId: string) => {
    const at = groups.find((g) => g.id === groupId)?.at;
    return at === undefined ? undefined : updatedLabel(Date.parse(at), now);
  };
  return (
    <Panel title="History">
      <ul aria-label="History" class="m-0 flex list-none flex-col gap-1.5 p-0">
        {groups.map((g) => (
          <HistoryLine key={g.id} group={g} timeOf={timeOf} now={now} />
        ))}
      </ul>
      {setup.hasMoreChanges.value && (
        <button type="button" class={KEY} onClick={() => void setup.loadMoreChanges()}>
          Show more
        </button>
      )}
    </Panel>
  );
}

function HistoryLine({
  group,
  timeOf,
  now,
}: {
  group: ScheduleChangeGroup;
  timeOf: (groupId: string) => string | undefined;
  now: number;
}) {
  return (
    <li class="text-sm">
      <strong>{group.by ?? 'Someone'}</strong> {groupText(group, timeOf)}{' '}
      <span class="text-xs text-text-muted">· {updatedLabel(Date.parse(group.at), now)}</span>
    </li>
  );
}
