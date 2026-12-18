import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, Modal } from '@/components/dialog';
import type { FileBundle } from '@/models/bundle-editor.model';
import type { LeaveGuard } from './use-leave-guard';
import type { SaveAction } from './use-save';

// Save's parts shared by the overlay and style editors (Docs/Specs/stream-control-overlay-editor.md §5).

/** Save in the sub-header, with what failed beside it. */
export function SaveBar({ editor, save }: { editor: FileBundle; save: SaveAction }) {
  return (
    <span class="flex min-w-0 items-center gap-3">
      {save.problem.value && (
        <span
          role="alert"
          class="max-w-[40ch] truncate text-xs text-danger-500"
          title={save.problem.value}
        >
          {save.problem}
        </span>
      )}
      <button
        type="button"
        class="ht-navkey cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
        disabled={editor.unsavedCount.value === 0 || save.saving.value}
        onClick={() => void save.run()}
      >
        {save.saving.value ? 'Saving…' : 'Save'}
      </button>
    </span>
  );
}

/** `Saved` after a save, else the unsaved count: at the end of the editor panel's header row. */
export function SaveStatus({ editor, save }: { editor: FileBundle; save: SaveAction }) {
  const count = editor.unsavedCount.value;
  return (
    <span class="ml-auto shrink-0 text-xs text-text-muted" aria-live="polite">
      {save.saved.value
        ? 'Saved'
        : count > 0
          ? `${count} unsaved ${count === 1 ? 'change' : 'changes'}`
          : ''}
    </span>
  );
}

/** Files changed elsewhere since they were opened: Overwrite them, or keep editing. */
export function ConflictDialog({ save }: { save: SaveAction }) {
  const conflicts = save.conflicts.value;
  if (!conflicts) return null;
  return (
    <Modal title="Changed elsewhere" onClose={save.keepEditing}>
      <p class="mt-0 text-sm">
        <strong>{conflicts.join(', ')}</strong> {conflicts.length === 1 ? 'was' : 'were'} changed
        elsewhere since you opened {conflicts.length === 1 ? 'it' : 'them'}.
      </p>
      <div class="flex justify-end gap-2">
        <button type="button" class={KEY} autofocus onClick={save.keepEditing}>
          Keep editing
        </button>
        <button type="button" class={KEY} onClick={() => void save.overwrite()}>
          Overwrite
        </button>
      </div>
    </Modal>
  );
}

/** Leaving with unsaved changes: Leave or Stay. */
export function LeaveDialog({ editor, guard }: { editor: FileBundle; guard: LeaveGuard }) {
  if (!guard.pending.value) return null;
  const count = editor.unsavedCount.value;
  return (
    <ConfirmDialog
      title="Unsaved changes"
      confirmLabel="Leave"
      pendingLabel="Leaving…"
      cancelLabel="Stay"
      onClose={guard.stay}
      onConfirm={async () => {
        guard.leave();
        return { ok: true, value: undefined };
      }}
    >
      Leave without saving {count} {count === 1 ? 'change' : 'changes'}?
    </ConfirmDialog>
  );
}
