import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

/**
 * A value the Rust side owns: read once with `command`, then replaced by each `event`. Null until the first read.
 * `refetch` events carry no usable payload (`config://changed`), so the command is read again instead.
 */
export function useTauriValue<T>(command: string, event: string, refetch = false): T | null {
  const [value, setValue] = useState<T | null>(null);

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    let unmounted = false;
    const read = () =>
      invoke<T>(command)
        .then((v) => !unmounted && setValue(v))
        .catch(console.error);
    read();
    listen<T>(event, (e) => (refetch ? read() : setValue(e.payload)))
      .then((fn) => {
        if (unmounted) fn();
        else unlisten = fn;
      })
      .catch(console.error);
    return () => {
      unmounted = true;
      unlisten?.();
    };
  }, [command, event, refetch]);

  return value;
}
