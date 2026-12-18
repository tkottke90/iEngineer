import { batch, useSignal, useSignalEffect, type ReadonlySignal } from '@preact/signals';
import { useRef } from 'preact/hooks';
import { readOverlayData, type DataSource } from '@/services/overlays.service';

export type OverlayDataState = 'loading' | 'ready' | 'no-live' | 'offline';

const POLL_MS = 2_000;

export interface OverlayData {
  /** The overlay context (`/o/_data`'s `data`): what templates render from. */
  data: ReadonlySignal<unknown>;
  state: ReadonlySignal<OverlayDataState>;
}

/**
 * The overlay data, read every 2 s while `active` (a reference tab shows), from live or sample data as the preview is.
 * A new source starts over; the server unreachable keeps the last values (Docs/Specs/stream-control-overlay-references.md §4).
 */
export function useOverlayData(
  source: ReadonlySignal<DataSource>,
  active: ReadonlySignal<boolean>,
  read = readOverlayData,
  /** The overlay being edited, whose owner's metrics the data carries. */
  overlay: string | null = null,
): OverlayData {
  const data = useSignal<unknown>(null);
  const state = useSignal<OverlayDataState>('loading');
  const lastSource = useRef<DataSource | null>(null);
  const version = useRef<number | null>(null);

  useSignalEffect(() => {
    const on = active.value;
    const from = source.value;
    if (!on) return;
    if (lastSource.current !== from) {
      lastSource.current = from;
      version.current = null;
      batch(() => {
        data.value = null;
        state.value = 'loading';
      });
    }

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const answer = await read(from, version.current, overlay);
        if (stopped) return;
        if (answer.kind === 'data') {
          version.current = answer.version;
          batch(() => {
            data.value = answer.data;
            state.value = 'ready';
          });
        } else if (answer.kind === 'no-live') {
          version.current = null;
          state.value = 'no-live';
        } else if (state.peek() === 'offline') {
          state.value = 'ready';
        }
      } catch {
        if (!stopped) state.value = 'offline';
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });

  return { data, state };
}
