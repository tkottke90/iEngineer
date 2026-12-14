import '@tkottke90/theme-hexagon-tactical';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The theme documents Preact 10. These check the behaviour the app relies on still holds on Preact 11.
describe('theme elements under Preact 11', () => {
  let host: HTMLDivElement;

  afterEach(() => {
    render(null, host);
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

  it('fires onClick', () => {
    const onClick = vi.fn();
    mount(<theme-toolbar-button material="graphite" label="Preferences" onClick={onClick} />);
    host.querySelector('theme-toolbar-button')!.click();
    expect(onClick).toHaveBeenCalledOnce();
  });
});
