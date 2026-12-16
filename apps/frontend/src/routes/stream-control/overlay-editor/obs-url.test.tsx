import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';

const clipboard = vi.hoisted(() => ({ copyText: vi.fn<(text: string) => Promise<boolean>>() }));
vi.mock('@/utilities/clipboard', () => clipboard);
const api = vi.hoisted(() => ({
  getOverlayUrl: vi.fn<(path: string) => Promise<string>>(),
  resetOverlayUrl: vi.fn<(path: string) => Promise<string>>(),
}));
vi.mock('@/services/overlays.service', async (original) => ({ ...(await original<object>()), ...api }));

const { ObsUrl, ObsUrlSettings } = await import('./obs-url');

const PATH = '0123456789abcdef/board';
const KEYED = `/o/${PATH}/${'K'.repeat(22)}/`;

describe('ObsUrl', () => {
  const host = document.createElement('div');
  const MASKED = `${location.origin}/o/${PATH}/••••••/`;

  beforeEach(() => {
    vi.useFakeTimers();
    clipboard.copyText.mockReset().mockResolvedValue(true);
    api.getOverlayUrl.mockReset().mockResolvedValue(KEYED);
    act(() => render(<ObsUrl path={PATH} />, host));
  });

  afterEach(() => {
    render(null, host);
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

  it('asks for no URL until Copy URL is pressed', () => {
    expect(api.getOverlayUrl).not.toHaveBeenCalled();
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

describe('ObsUrlSettings', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    api.resetOverlayUrl.mockReset().mockResolvedValue(KEYED);
    act(() => render(<ObsUrlSettings path={PATH} />, host));
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

  it('explains what resetting does', () => {
    expect(host.textContent).toContain('Your URL for OBS. Resetting it stops the OBS sources that use it.');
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
    expect(host.querySelector('[role="status"]')?.textContent).toBe('New URL ready. Copy it into OBS.');
    expect(host.querySelector('dialog')).toBeNull();
  });

  it('keeps the dialog open with the error when the reset fails', async () => {
    api.resetOverlayUrl.mockRejectedValue(new TypeError('Failed to fetch'));
    act(() => button('Reset URL').click());
    await act(async () => button('Reset').click());
    await settle();
    expect(host.querySelector('dialog [role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });
});
