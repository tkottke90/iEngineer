import { useSignal, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

export interface LeaveGuard {
  /** Where a link was going when it was stopped; null when no question is open. */
  pending: ReadonlySignal<string | null>;
  leave(): void;
  stay(): void;
}

/**
 * Asks before leaving the page with unsaved changes. Closing or reloading the tab gets the browser's own warning;
 * an in-app link is stopped and its destination held until the user answers.
 */
export function useLeaveGuard(
  unsaved: ReadonlySignal<number>,
  go: (href: string) => void,
): LeaveGuard {
  const pending = useSignal<string | null>(null);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (unsaved.peek() > 0) e.preventDefault();
    };
    // Capture: the router's own link handling listens on the document's bubble phase, after this.
    const onClick = (e: MouseEvent) => {
      if (
        unsaved.peek() === 0 ||
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey
      )
        return;
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.target || link.hasAttribute('download')) return;
      const url = new URL(link.href, location.href);
      if (
        url.origin !== location.origin ||
        url.pathname + url.search === location.pathname + location.search
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      pending.value = url.pathname + url.search;
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [unsaved, pending]);

  return {
    pending,
    leave() {
      const href = pending.peek();
      pending.value = null;
      if (href) go(href);
    },
    stay() {
      pending.value = null;
    },
  };
}
