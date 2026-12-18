import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@/models/user.model';
import { ApiError } from '@/services/api';

const current = vi.hoisted(() => ({ user: null as unknown as Signal<User | null> }));
const account = vi.hoisted(() => ({ rename: vi.fn(), setPreferences: vi.fn() }));
const iracing = vi.hoisted(() => ({ accept: vi.fn(), unlink: vi.fn(), dismiss: vi.fn() }));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/preferences/general', query: {}, route: vi.fn() }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <div>
      {subHeader}
      {children}
    </div>
  ),
}));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  current.user = signal<User | null>(null);
  return { useCurrentUser: () => current.user, accountActions: account, iracingActions: iracing };
});
vi.mock('./clients-list', () => ({ ClientsList: () => <p>clients</p> }));

const { GeneralPage, withoutPath } = await import('./general-page');

const JANE = { sub: 's', displayName: 'Jane Doe', signInName: 'Jane Doe', email: null };

describe('withoutPath', () => {
  it('drops the field the server names', () => {
    expect(withoutPath('displayName: A name is at most 64 characters')).toBe(
      'A name is at most 64 characters',
    );
  });

  it('leaves a message without a field alone', () => {
    expect(withoutPath("Couldn't reach the server")).toBe("Couldn't reach the server");
  });
});

describe('GeneralPage', () => {
  const host = document.createElement('div');
  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
  const mount = () => act(() => render(<GeneralPage />, host));
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
  const typeName = (value: string) =>
    act(() => {
      const input = host.querySelector<HTMLInputElement>('input[name="displayName"]')!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

  beforeEach(() => {
    document.body.appendChild(host);
    current.user.value = new User(JANE);
    account.rename.mockReset().mockImplementation(async (name: string | null) => {
      const next = new User({ ...JANE, displayName: name ?? 'Jane Doe' });
      current.user.value = next;
      return next;
    });
    iracing.unlink.mockReset().mockResolvedValue(new User(JANE));
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('shows the three panels', () => {
    mount();

    expect([...host.querySelectorAll('section h2')].map((h) => h.textContent)).toEqual([
      'Display name',
      'iRacing account',
      'Desktop clients',
    ]);
  });

  it('saves a new name, trimmed', async () => {
    mount();
    typeName('  Speedy J ');

    await act(async () => {
      button('Save').click();
    });
    await settle();

    expect(account.rename).toHaveBeenCalledWith('Speedy J');
    expect(host.querySelector<HTMLInputElement>('input[name="displayName"]')!.value).toBe(
      'Speedy J',
    );
  });

  it('cannot save an empty or unchanged name', () => {
    mount();
    expect(button('Save').disabled).toBe(true);

    typeName('   ');
    expect(button('Save').disabled).toBe(true);
  });

  it("shows the server's reason without the field name", async () => {
    account.rename.mockRejectedValue(
      new ApiError(400, 'bad', 'invalid', 'displayName: A name cannot hold control characters'),
    );
    mount();
    typeName('Jane X');

    await act(async () => {
      button('Save').click();
    });
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'A name cannot hold control characters',
    );
  });

  it('offers the sign-in name back once a name is chosen', async () => {
    current.user.value = new User({ ...JANE, displayName: 'Speedy J' });
    mount();

    await act(async () => {
      button('Use my sign-in name (Jane Doe)').click();
    });
    await settle();

    expect(account.rename).toHaveBeenCalledWith(null);
  });

  it('offers no way back while the name is the sign-in name', () => {
    mount();

    expect(host.textContent).not.toContain('Use my sign-in name');
  });

  it('asks before clearing the iRacing account, saying past sessions stay', async () => {
    current.user.value = new User({ ...JANE, iracingId: '1000', iracingName: 'Jane Doe' });
    mount();

    act(() => button('Clear').click());
    const dialog = host.querySelector('dialog[open]')!;
    expect(dialog.getAttribute('aria-label')).toBe('Clear your iRacing account?');
    expect(dialog.textContent).toContain(
      'New sessions with this ID will no longer be added. Sessions already found stay yours.',
    );
    expect(iracing.unlink).not.toHaveBeenCalled();

    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Clear')!;
    await act(async () => {
      confirm.click();
    });
    await settle();

    expect(iracing.unlink).toHaveBeenCalledOnce();
    expect(host.querySelector('dialog[open]')).toBeNull();
  });

  it('waits for the user before showing the panels', () => {
    current.user.value = null;
    mount();

    expect(host.textContent).toContain('Loading…');
  });
});
