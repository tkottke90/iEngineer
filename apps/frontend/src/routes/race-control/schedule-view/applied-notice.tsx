import { X } from 'lucide-preact';
import { KEY } from '@/components/camera/camera-controls';
import type { WaysToAdjust } from '@/models/ways-to-adjust.model';

// After an Apply (Docs/Specs/schedule-adjust-view.md §2.1, A14): which way the plan now follows, with Undo. Only for
// the member who applied it; everyone sees the change in Changes.

export function AppliedAdjustNotice({ adjust }: { adjust: WaysToAdjust }) {
  const applied = adjust.applied.value;
  if (!applied) return null;
  return (
    <div
      role="status"
      class="flex w-full flex-wrap items-center gap-2 rounded-theme border border-brand-500 bg-surface p-3 text-sm"
    >
      <span class="flex-1">
        {applied.error ?? (
          <>
            <strong>Applied:</strong> {applied.title}. The plan now follows it.
          </>
        )}
      </span>
      <button
        type="button"
        class={`${KEY} min-h-10 md:min-h-0`}
        onClick={() => void adjust.undoApplied()}
      >
        Undo
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        class="cursor-pointer rounded-theme-sm p-1 text-text-muted hover:text-text"
        onClick={() => adjust.dismiss()}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
