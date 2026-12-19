import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Drawer } from './drawer';

describe('Drawer', () => {
  let host: HTMLDivElement;
  const onClose = vi.fn();
  const dialog = () => host.querySelector('dialog')!;

  beforeEach(async () => {
    onClose.mockReset();
    host = document.createElement('div');
    document.body.append(host);
    await act(() =>
      render(
        <Drawer title="My settings" onClose={onClose} footer={<button type="button">Save</button>}>
          <p>body</p>
        </Drawer>,
        host,
      ),
    );
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('opens as a modal with its title, body and footer', () => {
    expect(dialog().hasAttribute('open')).toBe(true);
    expect(dialog().getAttribute('aria-label')).toBe('My settings');
    expect(dialog().querySelector('h2')?.textContent).toBe('My settings');
    expect(dialog().querySelector('p')?.textContent).toBe('body');
    expect([...dialog().querySelectorAll('button')].at(-1)?.textContent).toBe('Save');
  });

  it('asks to close on ✕, Escape and the backdrop, and never closes itself', async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
    const escape = new Event('cancel', { cancelable: true });
    await act(async () => {
      dialog().dispatchEvent(escape);
    });
    await act(async () => dialog().click());
    await act(async () => host.querySelector('p')!.click());
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(escape.defaultPrevented).toBe(true);
    expect(dialog().hasAttribute('open')).toBe(true);
  });

  it('closes when it goes away', async () => {
    const el = dialog();
    await act(() => render(null, host));
    expect(el.hasAttribute('open')).toBe(false);
  });
});
