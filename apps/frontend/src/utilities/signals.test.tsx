import { signal, type ReadonlySignal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { useStableComputed } from './signals';

describe('useStableComputed', () => {
  const host = document.createElement('div');
  afterEach(() => act(() => render(null, host)));

  function capture(source: ReadonlySignal<{ n: number }>, seen: unknown[]) {
    function Probe() {
      const stable = useStableComputed(() => [{ n: source.value.n }]);
      seen.push(stable.value);
      return null;
    }
    act(() => render(<Probe />, host));
  }

  it('keeps the same object, and does not re-render, while the content is equal', () => {
    const source = signal({ n: 1 });
    const seen: unknown[] = [];
    capture(source, seen);
    act(() => {
      source.value = { n: 1 };
    });
    expect(seen).toHaveLength(1);
  });

  it('gives a new object, and re-renders, when the content changes', () => {
    const source = signal({ n: 1 });
    const seen: unknown[] = [];
    capture(source, seen);
    act(() => {
      source.value = { n: 2 };
    });
    expect(seen).toEqual([[{ n: 1 }], [{ n: 2 }]]);
  });
});
