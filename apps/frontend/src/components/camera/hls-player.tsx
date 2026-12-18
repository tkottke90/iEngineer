import { useSignal } from '@preact/signals';
import type Hls from 'hls.js';
import type { ComponentChildren } from 'preact';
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
// Playback sits 3–4 segments behind the newest (the target is 3; the edge jumps a segment per playlist refresh), so
// half a target beyond it is behind live. Native players report no segment length: a fixed allowance for 10 s segments.
const BEHIND_FACTOR = 1.5;
const NATIVE_BEHIND_S = 45;

// The light build (no subtitles, alternate audio or DRM) in its own chunk, fetched only when a stream is shown.
const loadHls: HlsLoader = () => import('hls.js/light');

// hls.js needs Media Source (Managed Media Source on iOS 17.1+). Checked before loading it, so a browser without
// either (an older iPhone) plays natively without fetching the chunk.
const hasMediaSource = () => 'MediaSource' in globalThis || 'ManagedMediaSource' in globalThis;

function seekableEnd(media: HTMLVideoElement): number | null {
  return media.seekable.length ? media.seekable.end(media.seekable.length - 1) : null;
}

const LIVE_BUTTON =
  'flex cursor-pointer items-center gap-1 text-xs text-text-muted hover:text-text';

/**
 * A muted, autoplaying HLS stream (Docs/Specs/camera-drawer-hls.md). hls.js first, even where the browser plays HLS
 * itself: Chrome's native HLS cannot seek and has none of the caps or retries below. Native is the fallback.
 * Under it, a status line, a Live / Go to live button, then `actions`.
 */
export function HlsPlayer({
  url,
  loader = loadHls,
  actions,
}: {
  url: string;
  loader?: HlsLoader;
  actions?: ComponentChildren;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const goLive = useRef(() => {});
  const status = useSignal<Status>('connecting');
  const live = useSignal(true);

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
    const onProgress = () => {
      const lag = hls ? hls.latency : (seekableEnd(media) ?? media.currentTime) - media.currentTime;
      const limit = hls?.targetLatency ? hls.targetLatency * BEHIND_FACTOR : NATIVE_BEHIND_S;
      live.value = !media.paused && lag <= limit;
    };
    goLive.current = () => {
      const target = hls ? hls.liveSyncPosition : seekableEnd(media);
      if (target != null) media.currentTime = target;
      // A native player with no seekable range: reloading the playlist starts at the live edge.
      else if (!hls) media.src = url;
      media.play()?.catch(() => {});
    };
    status.value = 'connecting';
    live.value = true;
    // `playing` too: after a network retry the same source resumes without another `loadeddata`.
    media.addEventListener('loadeddata', onPlaying);
    media.addEventListener('playing', onPlaying);
    media.addEventListener('timeupdate', onProgress);
    media.addEventListener('pause', onProgress);

    const start = () => {
      loader().then(
        ({ default: HlsClass }) => {
          if (cancelled) return;
          if (!HlsClass.isSupported()) {
            playNatively();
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

    const playNatively = () => {
      if (media.canPlayType(NATIVE_HLS)) media.src = url;
      else status.value = 'unsupported';
    };

    if (hasMediaSource()) start();
    else playNatively();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      hls?.destroy();
      goLive.current = () => {};
      media.removeEventListener('loadeddata', onPlaying);
      media.removeEventListener('playing', onPlaying);
      media.removeEventListener('timeupdate', onProgress);
      media.removeEventListener('pause', onProgress);
      // Stops the download: a detached <video> keeps fetching until its source is gone.
      media.removeAttribute('src');
      media.load();
    };
  }, [url, loader, status, live]);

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
      <div class="flex items-center gap-3">
        {text && (
          <p role="status" class="m-0 text-xs text-text-muted">
            {text}
          </p>
        )}
        <div class="ml-auto flex items-center gap-3">
          {status.value === 'playing' && (
            <button type="button" class={LIVE_BUTTON} onClick={() => goLive.current()}>
              {live.value ? (
                <>
                  <span class="size-2 rounded-full bg-danger-500" aria-hidden="true" /> Live
                </>
              ) : (
                'Go to live'
              )}
            </button>
          )}
          {actions}
        </div>
      </div>
    </div>
  );
}
