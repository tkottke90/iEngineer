import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebouncedSave } from './use-debounced-save';

describe('useDebouncedSave', () => {
  let host: HTMLDivElement;
  let api: ReturnType<typeof useDebouncedSave<number>>;
  const save = vi.fn();

  function Probe() {
    api = useDebouncedSave(save, 500);
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    save.mockReset();
    host = document.createElement('div');
    act(() => render(<Probe />, host));
  });

  afterEach(() => {
    render(null, host);
    vi.useRealTimers();
  });

  it('saves the last value once the taps stop', () => {
    api.schedule(1);
    vi.advanceTimersByTime(300);
    api.schedule(2);
    vi.advanceTimersByTime(300);
    api.schedule(3);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(save.mock.calls).toEqual([[3]]);
  });

  it('saves at once on flush, and not again after', () => {
    api.schedule(4);
    api.flush();
    vi.advanceTimersByTime(1000);
    expect(save.mock.calls).toEqual([[4]]);
  });

  it('saves a pending value when the field goes away', () => {
    api.schedule(5);
    act(() => render(null, host));
    expect(save.mock.calls).toEqual([[5]]);
  });

  it('saves nothing with nothing pending', () => {
    api.flush();
    act(() => render(null, host));
    expect(save).not.toHaveBeenCalled();
  });
});
