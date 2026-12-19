import { KEY } from '@/components/camera/camera-controls';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { overwriteText } from './schedule.utils';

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
