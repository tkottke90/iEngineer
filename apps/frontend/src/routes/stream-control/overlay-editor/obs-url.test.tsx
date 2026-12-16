import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const clipboard = vi.hoisted(() => ({ copyText: vi.fn<(text: string) => Promise<boolean>>() }));
vi.mock('@/utilities/clipboard', () => clipboard);

const { ObsUrl } = await import('./obs-url');

describe('ObsUrl', () => {
  const host = document.createElement('div');
  const URL = `${location.origin}/o/board/`;

  beforeEach(() => {
    vi.useFakeTimers();
    clipboard.copyText.mockReset().mockResolvedValue(true);
    act(() => render(<ObsUrl slug="board" />, host));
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
    });

  it('shows the URL from the slug under OBS URL', () => {
    expect(host.textContent).toContain('OBS URL');
    expect(value().textContent).toBe(URL);
  });

  it('puts the whole URL in the title of the value and the button', () => {
    expect(value().title).toBe(URL);
    expect(button().title).toBe(URL);
  });

  it('hides the URL below md, leaving the button', () => {
    expect(value().parentElement?.className).toContain('hidden');
    expect(value().parentElement?.className).toContain('md:flex');
    expect(button().className).not.toContain('hidden');
  });

  it('copies the URL and says so', async () => {
    await click();
    expect(clipboard.copyText).toHaveBeenCalledWith(URL);
    expect(button().textContent).toBe('Copied');
  });

  it('reads Copy URL again after 2 s', async () => {
    await click();
    await act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(button().textContent).toBe('Copy URL');
  });

  it('says Copy failed when the URL cannot be copied', async () => {
    clipboard.copyText.mockResolvedValue(false);
    await click();
    expect(button().textContent).toBe('Copy failed');
  });

  it('leaves no timer running once unmounted', async () => {
    await click();
    act(() => render(null, host));
    expect(vi.getTimerCount()).toBe(0);
  });
});
