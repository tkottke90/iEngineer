import { signal, type ReadonlySignal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countRenders, type RenderCount } from '@/testing/render-count';

// Signals hook Preact's internals. The repo root has the hub's Preact 10; if signals resolved that copy, these fail.
describe('signals on this app’s Preact', () => {
  const host = document.createElement('div');
  let renders: RenderCount;

  beforeEach(() => {
    document.body.appendChild(host);
    renders = countRenders();
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    renders.restore();
  });

  function Reads({ value }: { value: ReadonlySignal<number> }) {
    return <p>{value.value}</p>;
  }

  function Binds({ value }: { value: ReadonlySignal<number> }) {
    return <p>{value}</p>;
  }

  it('re-renders a component that reads .value when the signal changes', () => {
    const value = signal(1);
    act(() => render(<Reads value={value} />, host));
    act(() => {
      value.value = 2;
    });
    expect(host.textContent).toBe('2');
    expect(renders.of(Reads)).toBe(2);
  });

  it('updates a signal passed as text without rendering the component again', () => {
    const value = signal(1);
    act(() => render(<Binds value={value} />, host));
    const text = host.querySelector('p')!.firstChild;
    act(() => {
      value.value = 2;
    });
    expect(host.textContent).toBe('2');
    expect(host.querySelector('p')!.firstChild).toBe(text);
    expect(renders.of(Binds)).toBe(1);
  });
});
