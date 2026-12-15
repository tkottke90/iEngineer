import { useSignal } from '@preact/signals';
import type Hls from 'hls.js';
import { useEffect, useRef } from 'preact/hooks';

export type HlsLoader = () => Promise<{ default: typeof Hls }>;

type Status = 'connecting' | 'playing' | 'retrying' | 'unsupported';

const STATUS_TEXT: Record<Status, string | null> = {
  connecting: 'Connecting…',
  playing: null,
  retrying: 'Stream unavailable, retrying…',
  unsupported: "This browser can't play HLS",
};

const NATIVE_HLS = 'application/vnd.apple.mpegurl';
const NETWORK_RETRY_MS = 5_000;
const REBUILD_MS = 10_000;
// hls.js keeps everything already played by default (an unbounded back buffer); a race runs for hours.
const CONFIG = { backBufferLength: 30, maxBufferLength: 30 };

// The light build (no subtitles, alternate audio or DRM) in its own chunk, fetched only when a stream is shown.
const loadHls: HlsLoader = () => import('hls.js/light');

/** A muted, autoplaying HLS stream: native where the browser has it (Safari), else hls.js (Docs/Specs/camera-drawer-hls.md). */
export function HlsPlayer({ url, loader = loadHls }: { url: string; loader?: HlsLoader }) {
  const video = useRef<HTMLVideoElement>(null);
  const status = useSignal<Status>('connecting');

  useEffect(() => {
    const media = video.current!;
    let hls: Hls | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const retry = (fn: () => void, ms: number) => {
      status.value = 'retrying';
      clearTimeout(timer);
      timer = setTimeout(fn, ms);
    };
    const onPlaying = () => {
      status.value = 'playing';
    };
    status.value = 'connecting';
    // `playing` too: after a network retry the same source resumes without another `loadeddata`.
    media.addEventListener('loadeddata', onPlaying);
    media.addEventListener('playing', onPlaying);

    const start = () => {
      loader().then(
        ({ default: HlsClass }) => {
          if (cancelled) return;
          if (!HlsClass.isSupported()) {
            status.value = 'unsupported';
            return;
          }
          const build = () => {
            hls?.destroy();
            const instance = new HlsClass(CONFIG);
            let mediaRecovered = false;
            instance.on(HlsClass.Events.ERROR, (_event, data) => {
              if (!data.fatal) return;
              if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR) {
                retry(() => instance.startLoad(), NETWORK_RETRY_MS);
              } else if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
                mediaRecovered = true;
                instance.recoverMediaError();
              } else {
                retry(build, REBUILD_MS);
              }
            });
            instance.loadSource(url);
            instance.attachMedia(media);
            hls = instance;
          };
          build();
        },
        // The chunk failed to load (offline, or a deploy replaced it): try again later.
        () => {
          if (!cancelled) retry(start, REBUILD_MS);
        },
      );
    };

    if (media.canPlayType(NATIVE_HLS)) media.src = url;
    else start();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      hls?.destroy();
      media.removeEventListener('loadeddata', onPlaying);
      media.removeEventListener('playing', onPlaying);
      // Stops the download: a detached <video> keeps fetching until its source is gone.
      media.removeAttribute('src');
      media.load();
    };
  }, [url, loader, status]);

  const text = STATUS_TEXT[status.value];
  return (
    <div class="flex flex-col gap-1">
      <div class="relative aspect-video overflow-hidden rounded-theme-sm bg-void">
        <video
          ref={video}
          aria-label="Race stream"
          class="absolute inset-0 size-full"
          muted
          autoplay
          playsinline
          controls
        />
      </div>
      {text && (
        <p role="status" class="m-0 text-xs text-text-muted">
          {text}
        </p>
      )}
    </div>
  );
}
