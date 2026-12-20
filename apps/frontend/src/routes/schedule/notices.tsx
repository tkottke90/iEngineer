import { CANDIDATE_KINDS, type CandidateKind } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { CANDIDATE_TITLES, overwriteText, schedulePath } from './schedule.utils';

// The S5 notices (Docs/Specs/schedule-undo-live.md §3): someone else's change replaced one of yours while the page was
// open. Undo reverts their change; a refusal shows why in place of the sentence.

const SMALL_KEY = `${KEY} min-h-10 md:min-h-0`;

export function OverwriteNotices({ setup }: { setup: ScheduleSetup }) {
  const notices = setup.notices.value;
  if (notices.length === 0) return null;
  return (
    <ul aria-label="Changes to yours" class="m-0 flex list-none flex-col gap-2 p-0">
      {notices.map(({ group, error }) => (
        <li
          key={group.id}
          role="status"
          class="flex w-full flex-wrap items-center gap-2 rounded-theme border border-warning-500 bg-surface p-3 text-sm"
        >
          <span class="min-w-0 flex-1">{error ?? overwriteText(group)}</span>
          {!error && (
            <button
              type="button"
              class={SMALL_KEY}
              onClick={() => void setup.undoFromNotice(group.id)}
            >
              Undo
            </button>
          )}
          <button type="button" class={SMALL_KEY} onClick={() => setup.dismissNotice(group.id)}>
            Dismiss
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * After Apply on the Generate page (Docs/Specs/schedule-generate.md §3): the schedule page opens with `?applied=` and
 * says which plan went in, with Undo for its group. Undo or Dismiss drops the query, so a reload does not show it again.
 */
export function AppliedNotice({ setup, id }: { setup: ScheduleSetup; id: number }) {
  const { query, route } = useLocation();
  const error = useSignal<string | null>(null);
  const kind = query.applied as CandidateKind | undefined;
  if (!kind || !CANDIDATE_KINDS.includes(kind)) return null;
  const group = setup.groups.value.find((g) => g.action === 'generate');
  const close = () => route(schedulePath(id), true);
  return (
    <div
      role="status"
      class="flex w-full flex-wrap items-center gap-2 rounded-theme border border-brand-500 bg-surface p-3 text-sm"
    >
      <span class="flex-1">
        {error.value ?? (
          <>
            <strong>Plan applied:</strong> {CANDIDATE_TITLES[kind]}.
          </>
        )}
      </span>
      {group && group.undo.ok && !group.undoneBy && (
        <button
          type="button"
          class={SMALL_KEY}
          onClick={async () => {
            const outcome = await setup.undo(group.id);
            if (outcome.ok) close();
            else error.value = outcome.message;
          }}
        >
          Undo
        </button>
      )}
      <button type="button" class={SMALL_KEY} onClick={close}>
        Dismiss
      </button>
    </div>
  );
}
