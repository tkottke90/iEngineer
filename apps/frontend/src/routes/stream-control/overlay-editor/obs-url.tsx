import { batch, useSignal, type Signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { LabelledValue } from '@/components/layout/labelled-value';
import { attempt, overlayError } from '@/models/overlay-list.model';
import type { OverlayUrl } from '@iracing-engineer/types';
import { usePublicUrl } from '@/services/app.service';
import { getOverlayUrl, resetOverlayUrl } from '@/services/overlays.service';
import { copyText } from '@/utilities/clipboard';
import { maskedOverlayUrl } from '../overlays.utils';

// The caller's own OBS URL for an overlay (Docs/Specs/overlay-public-urls.md): shown masked, fetched only when copied.

export type CopyState = 'idle' | 'copying' | 'copied' | 'failed';

const LABEL: Record<CopyState, string> = {
  idle: 'Copy URL',
  copying: 'Copy URL',
  copied: 'Copied',
  failed: 'Copy failed',
};

export interface CopyOverlayUrl {
  state: Signal<CopyState>;
  /** Why the copy failed: the server's words, or the URL to copy by hand. */
  problem: Signal<string | null>;
  copy(): Promise<void>;
}

/**
 * Copy URL: asks the server for the caller's URL (making their key on first use), then copies it: the full URL at the
 * configured public address, else the path at the browser's address.
 */
export function useCopyOverlayUrl(
  path: string,
  fetchUrl: (path: string) => Promise<OverlayUrl> = getOverlayUrl,
): CopyOverlayUrl {
  const state = useSignal<CopyState>('idle');
  const problem = useSignal<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    batch(() => {
      state.value = 'copying';
      problem.value = null;
    });
    let url: string;
    try {
      const answer = await fetchUrl(path);
      url = answer.url ?? `${location.origin}${answer.path}`;
    } catch (error) {
      batch(() => {
        state.value = 'failed';
        problem.value = overlayError(error);
      });
      return;
    }
    const ok = await copyText(url);
    batch(() => {
      state.value = ok ? 'copied' : 'failed';
      problem.value = ok ? null : `Copy failed. The URL is ${url}`;
    });
    timer.current = setTimeout(() => {
      state.value = 'idle';
    }, 2_000);
  };

  return { state, problem, copy };
}

/** The Copy URL button for a hook's state. */
export function CopyUrlButton({
  copy,
  class: className = KEY,
}: {
  copy: CopyOverlayUrl;
  class?: string;
}) {
  return (
    <button
      type="button"
      class={className}
      disabled={copy.state.value === 'copying'}
      title={copy.problem.value ?? undefined}
      onClick={() => void copy.copy()}
    >
      {LABEL[copy.state.value]}
    </button>
  );
}

const SUB_HEADER_KEY =
  'ht-navkey shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50';

/** The overlay's OBS URL (masked), Copy URL and Reset URL in the sub-header; the URL hides below md. */
export function ObsUrl({
  path,
  reset,
}: {
  path: string;
  reset?: (path: string) => Promise<OverlayUrl>;
}) {
  const copy = useCopyOverlayUrl(path);
  const masked = maskedOverlayUrl(path, usePublicUrl().value ?? location.origin);

  return (
    <span class="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
      <LabelledValue label="OBS URL" title={masked} class="hidden max-w-[36ch] md:flex">
        {masked}
      </LabelledValue>
      <CopyUrlButton copy={copy} class={SUB_HEADER_KEY} />
      <ResetUrlButton path={path} reset={reset} />
    </span>
  );
}

/**
 * Reset URL, for the owner and viewers alike (each resets only their own URL): asks first, then replaces the caller's
 * key, and reads `URL reset` for 2 s.
 */
export function ResetUrlButton({
  path,
  reset = resetOverlayUrl,
}: {
  path: string;
  reset?: (path: string) => Promise<OverlayUrl>;
}) {
  const confirming = useSignal(false);
  const done = useSignal(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <>
      <button
        type="button"
        class={SUB_HEADER_KEY}
        title={
          done.value
            ? 'New URL ready. Copy it into OBS.'
            : 'Your URL for OBS. Resetting it stops the OBS sources that use it.'
        }
        onClick={() => (confirming.value = true)}
      >
        {done.value ? 'URL reset' : 'Reset URL'}
      </button>
      {confirming.value && (
        <ConfirmDialog
          title="Reset the URL?"
          confirmLabel="Reset"
          pendingLabel="Resetting…"
          onClose={() => (confirming.value = false)}
          onConfirm={async () => {
            const outcome = await attempt(() => reset(path));
            if (outcome.ok) {
              clearTimeout(timer.current);
              batch(() => {
                done.value = true;
                confirming.value = false;
              });
              timer.current = setTimeout(() => {
                done.value = false;
              }, 2_000);
            }
            return outcome;
          }}
        >
          OBS sources using the current URL stop showing the overlay. Copy the new one into OBS.
        </ConfirmDialog>
      )}
    </>
  );
}
