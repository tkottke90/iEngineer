import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExploreSignal, ExploreSignals } from '@/services/explore-live.service';
import { parseTarget, targetParams, useLiveSignals } from './metric-pickers';

describe('parseTarget', () => {
  it('reads a car, then a driver, else your car', () => {
    expect(parseTarget({ car: '3' })).toEqual({ car: 3 });
    expect(parseTarget({ driver: 'd1' })).toEqual({ driver: 'd1' });
    expect(parseTarget({ car: 'x' })).toBe('mine');
    expect(parseTarget({})).toBe('mine');
  });
});

describe('targetParams', () => {
  it('puts the session and a car or driver in the URL, nothing for your car', () => {
    expect(targetParams('902:0', { car: 3 })).toEqual(['session=902%3A0', 'car=3']);
    expect(targetParams('902:0', { driver: 'a b' })).toEqual(['session=902%3A0', 'driver=a%20b']);
    expect(targetParams('902:0', 'mine')).toEqual(['session=902%3A0']);
    expect(targetParams(null, 'mine')).toEqual([]);
  });
});

describe('useLiveSignals', () => {
  const host = document.createElement('div');
  afterEach(() => act(() => render(null, host)));

  const setup = (enabled: boolean) => {
    let push: (s: ExploreSignal) => void = () => {};
    const signals: ExploreSignals = {
      subscribe: vi.fn((listener: (s: ExploreSignal) => void) => {
        push = listener;
        return () => {};
      }),
    };
    const doc = Object.assign(new EventTarget(), {
      visibilityState: 'visible' as DocumentVisibilityState,
    });
    const onSignal = vi.fn();
    function Probe() {
      useLiveSignals(enabled, onSignal, signals, doc as unknown as Document);
      return null;
    }
    act(() => render(<Probe />, host));
    return { signals, doc, onSignal, push: (s: ExploreSignal) => push(s) };
  };

  it('hands each signal on while enabled, and listens to nothing otherwise', () => {
    const on = setup(true);
    on.push({ kind: 'changed', sessionKey: 'k', versions: { laps: 1 } });
    expect(on.onSignal).toHaveBeenCalledTimes(1);
    act(() => render(null, host));
    expect(setup(false).signals.subscribe).not.toHaveBeenCalled();
  });

  it('holds signals in a hidden tab and hands over one join when shown', () => {
    const { doc, onSignal, push } = setup(true);
    doc.visibilityState = 'hidden';
    push({ kind: 'changed', sessionKey: 'k', versions: { laps: 1 } });
    expect(onSignal).not.toHaveBeenCalled();
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(onSignal).toHaveBeenCalledWith({ kind: 'joined', sessionKey: 'k' });
  });
});
