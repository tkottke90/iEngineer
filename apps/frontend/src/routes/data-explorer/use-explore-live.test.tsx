import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExploreModel } from '@/models/explore-query.model';
import type { ExploreSignal, ExploreSignals } from '@/services/explore-live.service';
import { useExploreLive } from './use-explore-live';

describe('useExploreLive', () => {
  const host = document.createElement('div');
  let push: (s: ExploreSignal) => void;
  let leave: ReturnType<typeof vi.fn<() => void>>;
  let signals: ExploreSignals;
  let doc: EventTarget & { visibilityState: DocumentVisibilityState };
  let model: {
    result: ReturnType<typeof signal<{ live: boolean } | null>>;
    onSignal: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
  };

  function Probe() {
    useExploreLive(model as unknown as ExploreModel, signals, doc as unknown as Document);
    return null;
  }
  const mount = () => act(() => render(<Probe />, host));
  const changed: ExploreSignal = { kind: 'changed', sessionKey: 'k', versions: { laps: 2 } };

  beforeEach(() => {
    leave = vi.fn<() => void>();
    signals = {
      subscribe: vi.fn((listener: (s: ExploreSignal) => void) => {
        push = listener;
        return leave;
      }),
    };
    doc = Object.assign(new EventTarget(), {
      visibilityState: 'visible' as DocumentVisibilityState,
    });
    model = {
      result: signal({ live: true }),
      onSignal: vi.fn(),
      refresh: vi.fn().mockResolvedValue(undefined),
    };
  });

  afterEach(() => act(() => render(null, host)));

  it('hands each signal to the model while the result is live', () => {
    mount();
    push(changed);
    expect(model.onSignal).toHaveBeenCalledWith(changed);
  });

  it('listens to nothing while the result is not live, and leaves once it is not', () => {
    model.result.value = { live: false };
    mount();
    expect(signals.subscribe).not.toHaveBeenCalled();

    act(() => {
      model.result.value = { live: true };
    });
    expect(signals.subscribe).toHaveBeenCalledTimes(1);
    act(() => {
      model.result.value = null;
    });
    expect(leave).toHaveBeenCalled();
  });

  it('fetches nothing in a hidden tab, then catches up once when shown', () => {
    mount();
    doc.visibilityState = 'hidden';
    push(changed);
    push(changed);
    expect(model.onSignal).not.toHaveBeenCalled();

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    doc.dispatchEvent(new Event('visibilitychange'));

    expect(model.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not fetch on being shown when no signal came', () => {
    mount();
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));

    expect(model.refresh).not.toHaveBeenCalled();
  });
});
