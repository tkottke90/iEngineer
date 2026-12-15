import { render } from 'preact';
import 'preact/compat';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Rows use memo from preact/compat, and importing compat installs its global hooks. The one that could bite:
// compat turns onChange on a text input into onInput. The app listens with onInput there, and onChange on selects.
describe('with preact/compat loaded', () => {
  const host = document.createElement('div');
  afterEach(() => render(null, host));

  it('fires a text input’s onInput once per input', () => {
    const onInput = vi.fn();
    act(() => render(<input type="search" onInput={onInput} />, host));
    host.querySelector('input')!.dispatchEvent(new Event('input', { bubbles: true }));
    expect(onInput).toHaveBeenCalledOnce();
  });

  it('fires a select’s onChange once per change', () => {
    const onChange = vi.fn();
    act(() =>
      render(
        <select onChange={onChange}>
          <option value="a">A</option>
          <option value="b">B</option>
        </select>,
        host,
      ),
    );
    const select = host.querySelector('select')!;
    select.value = 'b';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onChange).toHaveBeenCalledOnce();
  });
});
