import type { ScheduleChangeGroup, ScheduleDetail } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { Drawer } from '@/components/drawer';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { updatedLabel } from '@/routes/stream-control/overlays.utils';
import { canEverUndo, groupText, isSystemGroup } from './schedule.utils';
import { Panel } from './setup-panels';

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// The schedule's history (Docs/Specs/schedule-undo-live.md §3, schedule-history-drawer.md): the panel shows the newest
// 3 change groups with Undo; the drawer holds every group, with Restore to here and Show more. Undo never asks first,
// since an undo can itself be undone.

// Undo is a race-day action on a phone (M6): at least 40 px to tap below md.
const SMALL_KEY = `${KEY} min-h-10 md:min-h-0`;

/** How many groups the panel shows; the rest are in the drawer. */
const SHOWN = 3;

/** Undo for a surface: the panel and the drawer each show their own refusal. */
function useUndo(setup: ScheduleSetup) {
  const error = useSignal<string | null>(null);
  const undo = async (groupId: string) => {
    const outcome = await setup.undo(groupId);
    error.value = outcome.ok ? null : outcome.message;
  };
  return { undo, error };
}

/** A group's time by id, for the sentences that name another group ("Ben undid Tom's change"). */
function timeLookup(groups: readonly ScheduleChangeGroup[], now: number) {
  return (groupId: string) => {
    const at = groups.find((g) => g.id === groupId)?.at;
    return at === undefined ? undefined : updatedLabel(Date.parse(at), now);
  };
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" class="m-0 text-xs text-danger-500">
      {error}
    </p>
  ) : null;
}

export function HistoryPanel({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const now = Date.now();
  const groups = setup.groups.value;
  const timeOf = timeLookup(groups, now);
  const { undo, error } = useUndo(setup);
  const open = useSignal(false);
  const more = groups.length > SHOWN || setup.hasMoreChanges.value;

  return (
    <Panel
      title="History"
      id="history"
      action={
        more && (
          <button type="button" class={KEY} onClick={() => (open.value = true)}>
            All history
          </button>
        )
      }
    >
      <ErrorLine error={error.value} />
      <ul aria-label="History" class="m-0 flex list-none flex-col gap-2 p-0">
        {groups.slice(0, SHOWN).map((g) => (
          <HistoryLine
            key={g.id}
            compact
            group={g}
            d={d}
            timeOf={timeOf}
            now={now}
            onUndo={() => void undo(g.id)}
          />
        ))}
      </ul>
      {open.value && <HistoryDrawer setup={setup} d={d} onClose={() => (open.value = false)} />}
    </Panel>
  );
}

export function HistoryDrawer({
  setup,
  d,
  onClose,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  onClose: () => void;
}) {
  const now = Date.now();
  const groups = setup.groups.value;
  const timeOf = timeLookup(groups, now);
  const { undo, error } = useUndo(setup);
  const restoring = useSignal<ScheduleChangeGroup | null>(null);

  return (
    <Drawer title="History" onClose={onClose}>
      <div class="flex flex-col gap-3">
        <ErrorLine error={error.value} />
        <ul aria-label="All history" class="m-0 flex list-none flex-col gap-2 p-0">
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
      </div>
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
    </Drawer>
  );
}

function HistoryLine({
  compact,
  group,
  d,
  timeOf,
  now,
  onUndo,
  onRestore,
}: {
  /** The panel's form: no Restore to here. */
  compact?: boolean;
  group: ScheduleChangeGroup;
  d: ScheduleDetail;
  timeOf: (groupId: string) => string | undefined;
  now: number;
  onUndo: () => void;
  onRestore?: () => void;
}) {
  const mine = group.byUserId === d.you;
  const restorable = !compact && onRestore !== undefined && d.can.setPosition;
  return (
    <li class="flex flex-col gap-1 text-sm">
      <span>
        {isSystemGroup(group) ? (
          sentenceCase(groupText(group, timeOf))
        ) : (
          <>
            <strong>{group.by ?? 'Someone'}</strong> {groupText(group, timeOf)}
          </>
        )}{' '}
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
      {(canEverUndo(group) || restorable) && (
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
          {restorable && (
            <button type="button" class={SMALL_KEY} onClick={onRestore}>
              Restore to here
            </button>
          )}
        </span>
      )}
      {canEverUndo(group) && !group.undo.ok && !group.undoneBy && (
        <span class="text-xs text-text-muted">{group.undo.reason}</span>
      )}
    </li>
  );
}
