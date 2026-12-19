import '@tkottke90/theme-hexagon-tactical';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The theme documents Preact 10. These check the behaviour the app relies on still holds on Preact 11.
describe('theme elements under Preact 11', () => {
  let host: HTMLDivElement;

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  function mount(vnode: preact.ComponentChild) {
    host = document.createElement('div');
    document.body.append(host);
    render(vnode, host);
  }

  it('sets a boolean prop as a typed property', () => {
    mount(<theme-toolbar-button material="toggle" label="A" pressed={true} />);
    const el = host.querySelector('theme-toolbar-button')!;
    expect(el.pressed).toBe(true);

    render(<theme-toolbar-button material="toggle" label="A" pressed={false} />, host);
    expect(el.pressed).toBe(false);
  });

  it('sets a string prop as a property', () => {
    mount(<theme-counter value="P3" label="Position 3" />);
    expect(host.querySelector('theme-counter')!.value).toBe('P3');
  });

  it('sets checked on a checkbox as a property and fires onChange when it is clicked', async () => {
    const onChange = vi.fn();
    mount(<theme-input type="checkbox" checked={false} aria-label="Auto" onChange={onChange} />);
    const el = host.querySelector('theme-input')!;
    await el.updateComplete;
    expect(el.checked).toBe(false);

    el.click();

    expect(el.checked).toBe(true);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('fires onClick', () => {
    const onClick = vi.fn();
    mount(<theme-toolbar-button material="graphite" label="Preferences" onClick={onClick} />);
    host.querySelector('theme-toolbar-button')!.click();
    expect(onClick).toHaveBeenCalledOnce();
  });
});
