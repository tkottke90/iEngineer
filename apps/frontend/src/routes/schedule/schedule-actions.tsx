import type { ScheduleDetail } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, DANGER_KEY } from '@/components/dialog';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { schedulePath } from './schedule.utils';

/**
 * The owner's Copy and Delete, in the schedule page's sub-header (Docs/Specs/schedule-sub-header.md §2). Copy opens
 * the copy; Delete asks first (Z5), then goes back to the list. A refused copy is reported through `onError`.
 */
export function ScheduleActions({
  setup,
  d,
  onError,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  onError: (message: string) => void;
}) {
  const { route } = useLocation();
  const confirming = useSignal(false);
  return (
    <>
      {d.can.copy && (
        <button
          type="button"
          class={KEY}
          onClick={async () => {
            const outcome = await setup.copy();
            if (outcome.ok) route(schedulePath(outcome.value.id));
            else onError(outcome.message);
          }}
        >
          Copy
        </button>
      )}
      {d.can.delete && (
        <button type="button" class={DANGER_KEY} onClick={() => (confirming.value = true)}>
          Delete
        </button>
      )}
      {confirming.value && (
        <ConfirmDialog
          title="Delete this schedule?"
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          onClose={() => (confirming.value = false)}
          onConfirm={async () => {
            const outcome = await setup.remove();
            if (outcome.ok) route('/schedule');
            return outcome;
          }}
        >
          {`“${d.name}” is deleted for everyone on it, with its change log. This cannot be undone.`}
        </ConfirmDialog>
      )}
    </>
  );
}
