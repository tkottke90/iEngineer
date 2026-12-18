import type Hls from 'hls.js';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HlsPlayer, type HlsLoader } from './hls-player';

const URL_A = 'https://stream.lan/hls/a.m3u8';
const URL_B = 'https://stream.lan/hls/b.m3u8';

/** Stands in for hls.js: records calls and lets a test raise its errors. */
class FakeHls {
  static supported = true;
  static instances: FakeHls[] = [];
  static isSupported = () => FakeHls.supported;
  static Events = { ERROR: 'hlsError' };
  static ErrorTypes = {
    NETWORK_ERROR: 'networkError',
    MEDIA_ERROR: 'mediaError',
    OTHER_ERROR: 'otherError',
  };

  latency = 0;
  targetLatency: number | null = 30;
  liveSyncPosition: number | null = 100;
  handlers = new Map<string, (event: string, data: unknown) => void>();
  on = vi.fn((event: string, fn: (event: string, data: unknown) => void) =>
    this.handlers.set(event, fn),
  );
  loadSource = vi.fn();
  attachMedia = vi.fn();
  destroy = vi.fn();
  startLoad = vi.fn();
  recoverMediaError = vi.fn();

  constructor(public config: unknown) {
    FakeHls.instances.push(this);
  }

  fail(type: string, fatal = true) {
    this.handlers.get('hlsError')!('hlsError', { type, fatal, details: 'test' });
  }
}

let host: HTMLDivElement;
let loader: ReturnType<typeof vi.fn<HlsLoader>>;
let canPlay: string;

const video = () => host.querySelector('video')!;
const status = () => host.querySelector('[role="status"]')?.textContent ?? null;
const latest = () => FakeHls.instances.at(-1)!;

const liveButton = () =>
  [...host.querySelectorAll('button')].find((b) =>
    /^(Live|Go to live)$/.test(b.textContent!.trim()),
  ) ?? null;

/** jsdom never plays: give the video a playhead, a paused flag and a seekable range the test controls. */
function playhead(media: HTMLVideoElement, state: { t: number; paused: boolean; end?: number }) {
  Object.defineProperties(media, {
    paused: { configurable: true, get: () => state.paused },
    currentTime: {
      configurable: true,
      get: () => state.t,
      set: (v: number) => {
        state.t = v;
      },
    },
    seekable: {
      configurable: true,
      get: () =>
        state.end == null ? { length: 0 } : { length: 1, start: () => 0, end: () => state.end },
    },
  });
  return state;
}

async function fire(type: string) {
  await act(async () => {
    video().dispatchEvent(new Event(type));
  });
}

async function mount(url = URL_A) {
  await act(async () => render(<HlsPlayer url={url} loader={loader} />, host));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  FakeHls.supported = true;
  FakeHls.instances = [];
  canPlay = '';
  // jsdom has no Media Source; a browser that can run hls.js does.
  vi.stubGlobal('MediaSource', class {});
  loader = vi.fn<HlsLoader>(async () => ({ default: FakeHls as unknown as typeof Hls }));
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(
    () => canPlay as CanPlayTypeResult,
  );
  // jsdom has no media loading; the player calls load() to release a source.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
});

afterEach(() => {
  act(() => render(null, host));
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('HlsPlayer', () => {
  it('plays natively, without loading hls.js, when the browser has HLS but no Media Source', async () => {
    vi.unstubAllGlobals();
    canPlay = 'maybe';
    await mount();
    expect(video().getAttribute('src')).toBe(URL_A);
    expect(loader).not.toHaveBeenCalled();
  });

  it('plays through hls.js even when the browser plays HLS itself', async () => {
    canPlay = 'maybe';
    await mount();
    expect(FakeHls.instances).toHaveLength(1);
    expect(video().hasAttribute('src')).toBe(false);
  });

  it('plays natively when hls.js does not support the browser but the browser has HLS', async () => {
    FakeHls.supported = false;
    canPlay = 'maybe';
    await mount();
    expect(video().getAttribute('src')).toBe(URL_A);
    expect(FakeHls.instances).toHaveLength(0);
  });

  it("says the browser can't play HLS when it has neither Media Source nor native HLS", async () => {
    vi.unstubAllGlobals();
    await mount();
    expect(status()).toBe("This browser can't play HLS");
    expect(loader).not.toHaveBeenCalled();
  });

  it('plays through hls.js with capped buffers', async () => {
    await mount();
    expect(FakeHls.instances).toHaveLength(1);
    expect(latest().config).toEqual({ backBufferLength: 30, maxBufferLength: 30 });
    expect(latest().loadSource).toHaveBeenCalledWith(URL_A);
    expect(latest().attachMedia).toHaveBeenCalledWith(video());
  });

  it('starts muted, inline, with controls', async () => {
    await mount();
    expect(video().muted).toBe(true);
    expect(video().autoplay).toBe(true);
    expect(video().controls).toBe(true);
    expect(video().hasAttribute('playsinline')).toBe(true);
  });

  it('replaces the player when the URL changes', async () => {
    await mount(URL_A);
    const first = latest();
    await mount(URL_B);
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(FakeHls.instances).toHaveLength(2);
    expect(latest().loadSource).toHaveBeenCalledWith(URL_B);
  });

  it('destroys the player and releases the source when unmounted', async () => {
    canPlay = '';
    await mount();
    const media = video();
    const player = latest();
    media.setAttribute('src', 'blob:left-by-hls');
    await act(async () => render(null, host));
    expect(player.destroy).toHaveBeenCalledOnce();
    expect(media.hasAttribute('src')).toBe(false);
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalled();
  });

  it('creates no player when unmounted before hls.js has loaded', async () => {
    let resolve!: (m: { default: typeof Hls }) => void;
    loader = vi.fn<HlsLoader>(() => new Promise((r) => (resolve = r)));
    act(() => render(<HlsPlayer url={URL_A} loader={loader} />, host));
    act(() => render(null, host));
    await act(async () => resolve({ default: FakeHls as unknown as typeof Hls }));
    expect(FakeHls.instances).toHaveLength(0);
  });

  it("says the browser can't play HLS when hls.js does not support it and it has no native HLS", async () => {
    FakeHls.supported = false;
    await mount();
    expect(status()).toBe("This browser can't play HLS");
    expect(FakeHls.instances).toHaveLength(0);
  });

  it('shows Connecting… until the video has data', async () => {
    await mount();
    expect(status()).toBe('Connecting…');
    await act(async () => {
      video().dispatchEvent(new Event('loadeddata'));
    });
    expect(status()).toBeNull();
  });

  it('retries the download 5 s after a fatal network error', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await mount();
    act(() => latest().fail(FakeHls.ErrorTypes.NETWORK_ERROR));
    expect(status()).toBe('Stream unavailable, retrying…');
    act(() => {
      vi.advanceTimersByTime(4_999);
    });
    expect(latest().startLoad).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(latest().startLoad).toHaveBeenCalledOnce();
  });

  it('clears the retry message once the stream plays again', async () => {
    await mount();
    act(() => latest().fail(FakeHls.ErrorTypes.NETWORK_ERROR));
    await act(async () => {
      video().dispatchEvent(new Event('playing'));
    });
    expect(status()).toBeNull();
  });

  it('ignores an error hls.js recovers from itself', async () => {
    await mount();
    act(() => latest().fail(FakeHls.ErrorTypes.NETWORK_ERROR, false));
    expect(status()).toBe('Connecting…');
  });

  it('recovers from the first fatal media error in place', async () => {
    await mount();
    act(() => latest().fail(FakeHls.ErrorTypes.MEDIA_ERROR));
    expect(latest().recoverMediaError).toHaveBeenCalledOnce();
    expect(FakeHls.instances).toHaveLength(1);
  });

  it('rebuilds the player 10 s after a second fatal media error', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await mount();
    const first = latest();
    act(() => first.fail(FakeHls.ErrorTypes.MEDIA_ERROR));
    act(() => first.fail(FakeHls.ErrorTypes.MEDIA_ERROR));
    expect(status()).toBe('Stream unavailable, retrying…');
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(FakeHls.instances).toHaveLength(2);
    expect(latest().loadSource).toHaveBeenCalledWith(URL_A);
  });

  it('rebuilds the player 10 s after any other fatal error', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await mount();
    act(() => latest().fail(FakeHls.ErrorTypes.OTHER_ERROR));
    expect(status()).toBe('Stream unavailable, retrying…');
    act(() => {
      vi.advanceTimersByTime(9_999);
    });
    expect(FakeHls.instances).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(FakeHls.instances).toHaveLength(2);
  });

  it('cancels a pending retry when unmounted', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await mount();
    act(() => latest().fail(FakeHls.ErrorTypes.OTHER_ERROR));
    await act(async () => render(null, host));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(FakeHls.instances).toHaveLength(1);
  });

  it('tries loading hls.js again 10 s after its chunk failed to load', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    loader = vi
      .fn<HlsLoader>()
      .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
      .mockResolvedValue({ default: FakeHls as unknown as typeof Hls });
    await mount();
    expect(status()).toBe('Stream unavailable, retrying…');
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(loader).toHaveBeenCalledTimes(2);
    expect(FakeHls.instances).toHaveLength(1);
  });

  describe('Live button', () => {
    it('appears once the stream plays, not while connecting', async () => {
      await mount();
      expect(liveButton()).toBeNull();
      playhead(video(), { t: 70, paused: false });
      await fire('playing');
      expect(liveButton()?.textContent?.trim()).toBe('Live');
    });

    it('stays Live within half a target latency of the target', async () => {
      await mount();
      playhead(video(), { t: 70, paused: false });
      await fire('playing');
      latest().latency = 45;
      await fire('timeupdate');
      expect(liveButton()?.textContent?.trim()).toBe('Live');
    });

    it('offers Go to live when playback falls further behind', async () => {
      await mount();
      playhead(video(), { t: 40, paused: false });
      await fire('playing');
      latest().latency = 46;
      await fire('timeupdate');
      expect(liveButton()?.textContent?.trim()).toBe('Go to live');
    });

    it('offers Go to live when paused', async () => {
      await mount();
      const state = playhead(video(), { t: 70, paused: false });
      await fire('playing');
      state.paused = true;
      await fire('pause');
      expect(liveButton()?.textContent?.trim()).toBe('Go to live');
    });

    it("seeks to hls.js's live position and plays when clicked", async () => {
      await mount();
      const state = playhead(video(), { t: 40, paused: true });
      await fire('playing');
      await act(async () => liveButton()!.click());
      expect(state.t).toBe(100);
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    });

    it('seeks to the end of the seekable range when playing natively', async () => {
      vi.unstubAllGlobals();
      canPlay = 'maybe';
      await mount();
      const state = playhead(video(), { t: 100, paused: false, end: 200 });
      await fire('playing');
      await fire('timeupdate');
      expect(liveButton()?.textContent?.trim()).toBe('Go to live');
      await act(async () => liveButton()!.click());
      expect(state.t).toBe(200);
    });

    it('reloads the playlist when playing natively without a seekable range', async () => {
      vi.unstubAllGlobals();
      canPlay = 'maybe';
      await mount();
      const state = playhead(video(), { t: 30, paused: false });
      await fire('playing');
      state.paused = true;
      await fire('pause');
      video().removeAttribute('src');
      await act(async () => liveButton()!.click());
      expect(video().getAttribute('src')).toBe(URL_A);
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    });

    it('shows the given actions beside it', async () => {
      await act(async () =>
        render(
          <HlsPlayer url={URL_A} loader={loader} actions={<button type="button">Stream</button>} />,
          host,
        ),
      );
      expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toContain('Stream');
    });
  });
});
