import type { PreviewResult } from '@iracing-engineer/types';
import { batch, useSignal, useSignalEffect, type ReadonlySignal } from '@preact/signals';
import { useRef } from 'preact/hooks';
import type { OverlayEditor } from '@/models/overlay-editor.model';
import { overlayError } from '@/models/overlay-list.model';
import { previewOverlay } from '@/services/overlays.service';

const DEBOUNCE_MS = 500;

export interface Preview {
  /** The last session the server answered; null before the first render. */
  result: ReadonlySignal<PreviewResult | null>;
  /** Why the last render request failed (not a template error: those are in `result.error`). */
  failure: ReadonlySignal<string | null>;
  /** Counts renders, so the frame can reload a session it already shows. */
  renders: ReadonlySignal<number>;
}

/**
 * The overlay as edited, rendered by the server's preview session: at once when the preview is shown, then 500 ms
 * after edits stop, and after a save. Nothing renders while the editor shows (Docs/Specs/stream-control-overlay-editor.md §3).
 */
export function usePreview(
  editor: OverlayEditor,
  shown: ReadonlySignal<boolean>,
  render = previewOverlay,
): Preview {
  const result = useSignal<PreviewResult | null>(null);
  const failure = useSignal<string | null>(null);
  const renders = useSignal(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wasShown = useRef(false);
  const latest = useRef(0);

  useSignalEffect(() => {
    if (!shown.value) {
      wasShown.current = false;
      return;
    }
    // Tracked: an edit, or a save (which changes the files), renders again.
    void editor.drafts.value;
    void editor.files.value;
    const delay = wasShown.current ? DEBOUNCE_MS : 0;
    wasShown.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const ask = ++latest.current;
      try {
        const answer = await render(editor.path, editor.buffers(), result.peek()?.id);
        // A slower answer to an older request must not replace a newer one.
        if (ask !== latest.current) return;
        batch(() => {
          result.value = answer;
          failure.value = null;
          renders.value = renders.peek() + 1;
        });
      } catch (error) {
        if (ask === latest.current) failure.value = overlayError(error);
      }
    }, delay);
    return () => clearTimeout(timer.current);
  });

  return { result, failure, renders };
}
