import { useEffect, useRef } from 'preact/hooks';

/**
 * Runs `save` once taps stop for `ms` (the setup page's steppers, Docs/Specs/schedule-core.md §3): each call replaces
 * the pending value. `flush` saves a pending value at once; leaving the page flushes too, so no tap is lost.
 */
export function useDebouncedSave<T>(
  save: (value: T) => void,
  ms = 500,
): { schedule: (value: T) => void; flush: () => void } {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<{ value: T } | null>(null);
  const latest = useRef(save);
  latest.current = save;

  const flush = () => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (next) latest.current(next.value);
  };

  const schedule = (value: T) => {
    pending.current = { value };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, ms);
  };

  // Leaving the page saves what is pending; flush reads refs only, so the first one stays current.
  useEffect(() => flush, []);

  return { schedule, flush };
}
