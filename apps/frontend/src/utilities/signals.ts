import { useComputed, type ReadonlySignal } from '@preact/signals';
import { useRef } from 'preact/hooks';

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A computed value that keeps its previous object while `equal` says nothing changed, so readers are not notified.
 * For small derived lists rebuilt on every push whose content rarely changes (the connection statuses).
 */
export function useStableComputed<T>(
  compute: () => T,
  equal: (a: T, b: T) => boolean = sameJson,
): ReadonlySignal<T> {
  const previous = useRef<{ value: T } | null>(null);
  return useComputed(() => {
    const next = compute();
    if (previous.current && equal(previous.current.value, next)) return previous.current.value;
    previous.current = { value: next };
    return next;
  });
}
