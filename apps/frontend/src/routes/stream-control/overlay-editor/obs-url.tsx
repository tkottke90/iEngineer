import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { LabelledValue } from '@/components/layout/labelled-value';
import { copyText } from '@/utilities/clipboard';
import { overlayUrl } from '../overlays.utils';

const LABEL = { idle: 'Copy URL', copied: 'Copied', failed: 'Copy failed' } as const;

/** The overlay's OBS URL and Copy URL in the sub-header; the URL hides below md (Docs/Specs/stream-control-obs-url-header.md). */
export function ObsUrl({ slug }: { slug: string }) {
  const copy = useSignal<keyof typeof LABEL>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const url = overlayUrl(slug);

  return (
    <span class="flex min-w-0 items-center gap-3">
      <LabelledValue label="OBS URL" title={url} class="hidden max-w-[36ch] md:flex">
        {url}
      </LabelledValue>
      <button
        type="button"
        class="ht-navkey shrink-0 cursor-pointer"
        title={url}
        onClick={async () => {
          clearTimeout(timer.current);
          copy.value = (await copyText(url)) ? 'copied' : 'failed';
          timer.current = setTimeout(() => {
            copy.value = 'idle';
          }, 2_000);
        }}
      >
        {LABEL[copy.value]}
      </button>
    </span>
  );
}
