import { signal, type Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource, OverlayDataRead } from '@/services/overlays.service';
import { useOverlayData, type OverlayData } from './use-overlay-data';

describe('useOverlayData', () => {
  let host: HTMLDivElement;
  let read: ReturnType<
    typeof vi.fn<(source: DataSource, since: number | null) => Promise<OverlayDataRead>>
  >;
  let out: OverlayData;
  let source: Signal<DataSource>;
  let active: Signal<boolean>;

  function Probe() {
    out = useOverlayData(source, active, read);
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    host = document.createElement('div');
    source = signal<DataSource>('live');
    active = signal(true);
    read = vi.fn<(source: DataSource, since: number | null) => Promise<OverlayDataRead>>();
  });

  afterEach(() => {
    act(() => render(null, host));
    vi.useRealTimers();
  });

  const mount = () => act(async () => render(<Probe />, host));
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it('reads at once, then every 2 s with the version it has', async () => {
    read
      .mockResolvedValueOnce({ kind: 'data', data: { a: 1 }, version: 4 })
      .mockResolvedValue({ kind: 'unchanged' });
    await mount();
    expect(read).toHaveBeenCalledWith('live', null, null);
    expect(out.data.value).toEqual({ a: 1 });
    expect(out.state.value).toBe('ready');
    await tick(1_999);
    expect(read).toHaveBeenCalledOnce();
    await tick(1);
    expect(read).toHaveBeenLastCalledWith('live', 4, null);
    expect(out.data.value).toEqual({ a: 1 });
  });

  it('says there is no live data without a session', async () => {
    read.mockResolvedValue({ kind: 'no-live' });
    await mount();
    expect(out.state.value).toBe('no-live');
  });

  it('keeps the last values when the server cannot be reached', async () => {
    read
      .mockResolvedValueOnce({ kind: 'data', data: { a: 1 }, version: 4 })
      .mockRejectedValue(new TypeError('Failed to fetch'));
    await mount();
    await tick(2_000);
    expect(out.state.value).toBe('offline');
    expect(out.data.value).toEqual({ a: 1 });
  });

  it('stops reading when it is no longer shown', async () => {
    read.mockResolvedValue({ kind: 'unchanged' });
    await mount();
    await act(async () => {
      active.value = false;
    });
    await tick(10_000);
    expect(read).toHaveBeenCalledOnce();
  });

  it('stops reading once unmounted', async () => {
    read.mockResolvedValue({ kind: 'unchanged' });
    await mount();
    await act(async () => render(null, host));
    await tick(10_000);
    expect(read).toHaveBeenCalledOnce();
  });

  it('starts over from the new source', async () => {
    read
      .mockResolvedValueOnce({ kind: 'data', data: { a: 1 }, version: 4 })
      .mockResolvedValue({ kind: 'data', data: { s: 1 }, version: 1 });
    await mount();
    await act(async () => {
      source.value = 'sample';
    });
    await tick(0);
    expect(read).toHaveBeenLastCalledWith('sample', null, null);
    expect(out.data.value).toEqual({ s: 1 });
  });
});
