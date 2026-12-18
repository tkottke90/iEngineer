import { batch, useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import type { Outcome } from '@/models/overlay-list.model';
import { cn } from '@/utilities/cn';

// Modal dialogs shared by Stream Control's overlay pages (Docs/Specs/stream-control-overlay-list.md).

export const DANGER_KEY = cn(KEY, 'text-danger-500');

/** A modal dialog: opened with showModal(), so the browser traps focus, closes on Esc and dims the page. */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // The latest onClose: callers pass a new function each render, and reopening the dialog on each would lose focus.
  const closed = useRef(onClose);
  closed.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    const onClosed = () => closed.current();
    dialog.showModal();
    dialog.addEventListener('close', onClosed);
    return () => {
      dialog.removeEventListener('close', onClosed);
      if (dialog.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      class="ht-plate m-auto w-[min(28rem,calc(100%-2rem))] border-0 bg-transparent text-text backdrop:bg-void/70"
    >
      <h2 class="ht-plate-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function Field({
  label,
  children,
}: {
  label: ComponentChildren;
  children: ComponentChildren;
}) {
  return (
    <label class="flex flex-col gap-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
      {label}
      {children}
    </label>
  );
}

export interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  pendingLabel: string;
  /** The safe choice, focused (default `Cancel`). */
  cancelLabel?: string;
  onConfirm: () => Promise<Outcome<unknown>>;
  onClose: () => void;
  children: ComponentChildren;
}

/** A yes/no question with Cancel focused: the action cannot be undone. */
export function ConfirmDialog({
  title,
  confirmLabel,
  pendingLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onClose,
  children,
}: ConfirmDialogProps) {
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <p class="mt-0 text-sm">{children}</p>
      {error.value && (
        <p role="alert" class="m-0 mb-3 text-sm text-danger-500">
          {error}
        </p>
      )}
      <div class="flex justify-end gap-2">
        <button type="button" class={KEY} autofocus onClick={onClose}>
          {cancelLabel}
        </button>
        <button
          type="button"
          class={DANGER_KEY}
          disabled={pending.value}
          onClick={async () => {
            batch(() => {
              pending.value = true;
              error.value = null;
            });
            const outcome = await onConfirm();
            batch(() => {
              pending.value = false;
              if (!outcome.ok) error.value = outcome.message;
            });
          }}
        >
          {pending.value ? pendingLabel : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
