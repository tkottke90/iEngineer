import { X } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

interface DrawerProps {
  title: string;
  /** Asked to close: by ✕, Escape or a click on the backdrop. The caller decides whether it closes. */
  onClose: () => void;
  /** Buttons at the foot, such as Cancel and Save. */
  footer?: ComponentChildren;
  children: ComponentChildren;
}

/**
 * A modal panel down the right edge, full width on a phone (Docs/Specs/schedule-my-settings.md §1): the page behind is
 * dimmed and inert while it is open. Unlike `Modal`, it never closes itself: Escape and the backdrop ask the caller,
 * which can keep it open (to ask before discarding a draft).
 */
export function Drawer({ title, onClose, footer, children }: DrawerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // The latest onClose: callers pass a new function each render, and reopening the dialog on each would lose focus.
  const asked = useRef(onClose);
  asked.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    const onCancel = (e: Event) => {
      e.preventDefault();
      asked.current();
    };
    dialog.showModal();
    dialog.addEventListener('cancel', onCancel);
    return () => {
      dialog.removeEventListener('cancel', onCancel);
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      class="ht-plate fixed inset-y-0 right-0 left-auto m-0 flex h-auto max-h-none w-[min(32rem,100%)] max-w-none flex-col gap-4 border-0 bg-transparent text-text backdrop:bg-void/70"
      // A click on the dialog element itself is a click on its backdrop: its content covers the rest.
      onClick={(e) => {
        if (e.target === e.currentTarget) asked.current();
      }}
    >
      <div class="flex items-start justify-between gap-3">
        <h2 class="ht-plate-title m-0">{title}</h2>
        <button
          type="button"
          aria-label="Close"
          class="cursor-pointer rounded-theme-sm p-1 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-brand-500"
          onClick={() => asked.current()}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer && <div class="flex flex-wrap justify-end gap-2">{footer}</div>}
    </dialog>
  );
}
