import type { OverlayUrl } from '@iracing-engineer/types';
import type { Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';

const clipboard = vi.hoisted(() => ({ copyText: vi.fn<(text: string) => Promise<boolean>>() }));
vi.mock('@/utilities/clipboard', () => clipboard);
const api = vi.hoisted(() => ({
  getOverlayUrl: vi.fn<(path: string) => Promise<OverlayUrl>>(),
  resetOverlayUrl: vi.fn<(path: string) => Promise<OverlayUrl>>(),
}));
vi.mock('@/services/overlays.service', async (original) => ({
  ...(await original<object>()),
  ...api,
}));
const app = vi.hoisted(() => ({ publicUrl: null as unknown as Signal<string | null> }));
vi.mock('@/services/app.service', async () => {
  const { signal } = await import('@preact/signals');
  app.publicUrl = signal<string | null>(null);
  return { usePublicUrl: () => app.publicUrl };
});

const { ObsUrl } = await import('./obs-url');

const PATH = '0123456789abcdef/board';
const KEYED = `/o/${PATH}/${'K'.repeat(22)}/`;
const ANSWER: OverlayUrl = { path: KEYED, url: null };

describe('ObsUrl', () => {
  const host = document.createElement('div');
  const MASKED = `${location.origin}/o/${PATH}/••••••/`;

  beforeEach(() => {
    vi.useFakeTimers();
    clipboard.copyText.mockReset().mockResolvedValue(true);
    app.publicUrl.value = null;
    api.getOverlayUrl.mockReset().mockResolvedValue(ANSWER);
    act(() => render(<ObsUrl path={PATH} />, host));
  });

  afterEach(() => {
    act(() => render(null, host));
    vi.useRealTimers();
  });

  const value = () => host.querySelector('span[title]') as HTMLSpanElement;
  const button = () => host.querySelector('button') as HTMLButtonElement;
  const click = () =>
    act(async () => {
      button().click();
      await Promise.resolve();
      await Promise.resolve();
    });

  it('shows the URL with the key masked under OBS URL', () => {
    expect(host.textContent).toContain('OBS URL');
    expect(value().textContent).toBe(MASKED);
    expect(value().title).toBe(MASKED);
  });

  it('shows the configured public address in the masked URL', async () => {
    await act(() => {
      app.publicUrl.value = 'https://iengineer.example.com';
    });
    expect(value().textContent).toBe(`https://iengineer.example.com/o/${PATH}/••••••/`);
  });

  it('copies the full URL the server gives at the public address', async () => {
    api.getOverlayUrl.mockResolvedValue({
      path: KEYED,
      url: `https://iengineer.example.com${KEYED}`,
    });
    await click();
    expect(clipboard.copyText).toHaveBeenCalledWith(`https://iengineer.example.com${KEYED}`);
  });

  it('asks for no URL until Copy URL is pressed', () => {
    expect(api.getOverlayUrl).not.toHaveBeenCalled();
  });

  it('puts Reset URL after Copy URL', () => {
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Copy URL',
      'Reset URL',
    ]);
  });

  it('hides the URL below md, leaving the button', () => {
    expect(value().parentElement?.className).toContain('hidden');
    expect(value().parentElement?.className).toContain('md:flex');
    expect(button().className).not.toContain('hidden');
  });

  it("copies the caller's full URL and says so", async () => {
    await click();
    expect(api.getOverlayUrl).toHaveBeenCalledWith(PATH);
    expect(clipboard.copyText).toHaveBeenCalledWith(`${location.origin}${KEYED}`);
    expect(button().textContent).toBe('Copied');
  });

  it('reads Copy URL again after 2 s', async () => {
    await click();
    await act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(button().textContent).toBe('Copy URL');
  });

  it('says Copy failed, with the URL in the title, when it cannot be copied', async () => {
    clipboard.copyText.mockResolvedValue(false);
    await click();
    expect(button().textContent).toBe('Copy failed');
    expect(button().title).toBe(`Copy failed. The URL is ${location.origin}${KEYED}`);
  });

  it("says Copy failed, with the server's words, when the URL cannot be read", async () => {
    api.getOverlayUrl.mockRejectedValue(new ApiError(404, 'x', 'not_found', 'Overlay not found'));
    await click();
    expect(button().textContent).toBe('Copy failed');
    expect(button().title).toBe('Overlay not found');
    expect(clipboard.copyText).not.toHaveBeenCalled();
  });

  it('leaves no timer running once unmounted', async () => {
    await click();
    act(() => render(null, host));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Reset URL', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    api.resetOverlayUrl.mockReset().mockResolvedValue(ANSWER);
    act(() => render(<ObsUrl path={PATH} />, host));
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    vi.useRealTimers();
  });

  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

  it('explains what resetting does in its title', () => {
    expect(button('Reset URL').title).toBe(
      'Your URL for OBS. Resetting it stops the OBS sources that use it.',
    );
  });

  it('asks before resetting, and resets nothing on Cancel', async () => {
    act(() => button('Reset URL').click());
    expect(host.querySelector('dialog')?.getAttribute('aria-label')).toBe('Reset the URL?');
    act(() => button('Cancel').click());
    await settle();
    expect(api.resetOverlayUrl).not.toHaveBeenCalled();
  });

  it('resets the URL and says a new one is ready', async () => {
    act(() => button('Reset URL').click());
    await act(async () => button('Reset').click());
    await settle();
    expect(api.resetOverlayUrl).toHaveBeenCalledWith(PATH);
    expect(host.querySelector('dialog')).toBeNull();
    expect(button('URL reset').title).toBe('New URL ready. Copy it into OBS.');
  });

  it('reads Reset URL again after 2 s', async () => {
    vi.useFakeTimers();
    act(() => button('Reset URL').click());
    await act(async () => button('Reset').click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(button('URL reset')).toBeDefined();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(button('Reset URL')).toBeDefined();
  });

  it('keeps the dialog open with the error when the reset fails', async () => {
    api.resetOverlayUrl.mockRejectedValue(new TypeError('Failed to fetch'));
    act(() => button('Reset URL').click());
    await act(async () => button('Reset').click());
    await settle();
    expect(host.querySelector('dialog [role="alert"]')?.textContent).toBe(
      "Couldn't reach the server",
    );
  });
});
