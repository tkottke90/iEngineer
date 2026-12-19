import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { LabelledValue } from './labelled-value';

describe('LabelledValue', () => {
  const host = document.createElement('div');

  afterEach(() => {
    act(() => render(null, host));
  });

  const parts = () => [...(host.firstElementChild?.children ?? [])] as HTMLElement[];

  it('shows the label above the value', () => {
    act(() => render(<LabelledValue label="Track">Sebring</LabelledValue>, host));
    expect(parts().map((p) => p.textContent)).toEqual(['Track', 'Sebring']);
  });

  it('puts the title on the value', () => {
    act(() =>
      render(
        <LabelledValue label="OBS URL" title="http://x/o/a/">
          http://x/o/a/
        </LabelledValue>,
        host,
      ),
    );
    expect(parts()[1].title).toBe('http://x/o/a/');
  });

  it('has no title when none is given', () => {
    act(() => render(<LabelledValue label="Track">Sebring</LabelledValue>, host));
    expect(parts()[1].hasAttribute('title')).toBe(false);
  });

  it('adds the given classes to its own', () => {
    act(() =>
      render(
        <LabelledValue label="Car" class="hidden md:flex">
          GT3
        </LabelledValue>,
        host,
      ),
    );
    expect(host.firstElementChild?.className).toContain('hidden md:flex');
    expect(host.firstElementChild?.className).toContain('flex-col');
  });
});
