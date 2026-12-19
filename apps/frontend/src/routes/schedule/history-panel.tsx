import type { ScheduleChangeGroup, ScheduleDetail } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { updatedLabel } from '@/routes/stream-control/overlays.utils';
import { canEverUndo, groupText } from './schedule.utils';
import { Panel } from './setup-panels';

// The schedule's history (Docs/Specs/schedule-undo-live.md §3): one line per change group, newest first, with Undo
// and Restore to here. Undo never asks first, since an undo can itself be undone.

// Undo is a race-day action on a phone (M6): at least 40 px to tap below md.
const SMALL_KEY = `${KEY} min-h-10 md:min-h-0`;

export function HistoryPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const now = Date.now();
  const groups = setup.groups.value;
  const error = useSignal<string | null>(null);
  const restoring = useSignal<ScheduleChangeGroup | null>(null);
  const timeOf = (groupId: string) => {
    const at = groups.find((g) => g.id === groupId)?.at;
    return at === undefined ? undefined : updatedLabel(Date.parse(at), now);
  };
  const undo = async (groupId: string) => {
    const outcome = await setup.undo(groupId);
    error.value = outcome.ok ? null : outcome.message;
  };

  return (
    <Panel title="History">
      {error.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error.value}
        </p>
      )}
      <ul aria-label="History" class="m-0 flex list-none flex-col gap-2 p-0">
        {groups.map((g) => (
          <HistoryLine
            key={g.id}
            group={g}
            d={d}
            timeOf={timeOf}
            now={now}
            onUndo={() => void undo(g.id)}
            onRestore={() => (restoring.value = g)}
          />
        ))}
      </ul>
      {setup.hasMoreChanges.value && (
        <button type="button" class={KEY} onClick={() => void setup.loadMoreChanges()}>
          Show more
        </button>
      )}
      {restoring.value && (
        <ConfirmDialog
          title="Restore the signup?"
          confirmLabel="Restore"
          pendingLabel="Restoring…"
          onClose={() => (restoring.value = null)}
          onConfirm={async () => {
            const outcome = await setup.restore(restoring.value!.id);
            if (outcome.ok) restoring.value = null;
            return outcome;
          }}
        >
          Put every driver and spotter position back to how it was after this change? You can undo
          this.
        </ConfirmDialog>
      )}
    </Panel>
  );
}

function HistoryLine({
  group,
  d,
  timeOf,
  now,
  onUndo,
  onRestore,
}: {
  group: ScheduleChangeGroup;
  d: ScheduleDetail;
  timeOf: (groupId: string) => string | undefined;
  now: number;
  onUndo: () => void;
  onRestore: () => void;
}) {
  const mine = group.byUserId === d.you;
  return (
    <li class="flex flex-col gap-1 text-sm">
      <span>
        <strong>{group.by ?? 'Someone'}</strong> {groupText(group, timeOf)}{' '}
        <span class="text-xs text-text-muted">· {updatedLabel(Date.parse(group.at), now)}</span>
      </span>
      {(group.undoneBy || (mine && group.overwrittenBy.length > 0)) && (
        <span class="flex flex-wrap gap-1">
          {group.undoneBy && (
            <span class="ht-tag" data-state="off">
              Undone by {group.undoneBy.by ?? 'someone'}
            </span>
          )}
          {mine &&
            group.overwrittenBy.map((o) => (
              <span key={o.groupId} class="ht-tag" data-state="alert">
                Overwritten by {o.by ?? 'someone'}
              </span>
            ))}
        </span>
      )}
      <span class="flex flex-wrap items-center gap-2">
        {canEverUndo(group) && (
          <button
            type="button"
            class={SMALL_KEY}
            disabled={!group.undo.ok}
            aria-label={`Undo: ${groupText(group, timeOf)}`}
            onClick={onUndo}
          >
            Undo
          </button>
        )}
        {d.can.setPosition && (
          <button type="button" class={SMALL_KEY} onClick={onRestore}>
            Restore to here
          </button>
        )}
      </span>
      {canEverUndo(group) && !group.undo.ok && !group.undoneBy && (
        <span class="text-xs text-text-muted">{group.undo.reason}</span>
      )}
    </li>
  );
}
