import type { Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Outcome } from '@/models/overlay-list.model';
import type { ViewerSet } from '@/services/overlays.service';
import { User } from '@/models/user.model';

const current = vi.hoisted(() => ({
  user: null as unknown as Signal<User | null>,
  listUsers: null as unknown as Mock<() => Promise<unknown>>,
}));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  const { vi: v } = await import('vitest');
  current.user = signal<User | null>(null);
  current.listUsers = v.fn<() => Promise<unknown>>();
  return { useCurrentUser: () => current.user, listUsers: () => current.listUsers() };
});

const { ShareDialog } = await import('./share-dialog');

const ANA = { id: 2, displayName: 'Ana' };
const BEN = { id: 3, displayName: 'Ben' };

describe('ShareDialog', () => {
  let host: HTMLDivElement;
  let save: Mock<(viewers: ViewerSet) => Promise<Outcome<unknown>>>;
  let onClose: Mock<() => void>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    current.user.value = new User({
      id: 1,
      sub: 's',
      displayName: 'Me',
      email: null,
      groups: ['crew', 'pit'],
    });
    current.listUsers.mockResolvedValue([{ id: 1, displayName: 'Me' }, ANA, BEN]);
    save = vi
      .fn<(viewers: ViewerSet) => Promise<Outcome<unknown>>>()
      .mockResolvedValue({ ok: true, value: null });
    onClose = vi.fn<() => void>();
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

  async function mount(viewers = { users: [ANA], groups: ['alumni'] }) {
    await act(async () =>
      render(
        <ShareDialog
          name="Driver tag"
          current={() => Promise.resolve(viewers)}
          save={save}
          onClose={onClose}
        />,
        host,
      ),
    );
    await settle();
  }

  const search = (text: string) =>
    act(() => {
      const input = host.querySelector<HTMLInputElement>('input[name="people"]')!;
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent) === label,
    )!;
  const group = (name: string) =>
    host.querySelector<HTMLInputElement>(`input[name="group"][value="${name}"]`)!;
  const chips = () =>
    [...host.querySelectorAll('ul[aria-label="Shared with"] li')].map((li) => li.textContent);

  it('says what viewers can do', async () => {
    await mount();
    expect(host.querySelector('dialog')?.getAttribute('aria-label')).toBe('Share Driver tag');
    expect(host.textContent).toContain(
      'Viewers can open it, make their own copy and use it in OBS.',
    );
  });

  it('shows the people it is shared with as chips', async () => {
    await mount();
    expect(chips()).toEqual(['Ana']);
  });

  it('finds people by name, not the owner nor those already picked', async () => {
    await mount();
    search('e');
    const matches = [...host.querySelectorAll('ul[aria-label="Matching people"] button')].map(
      (b) => b.textContent,
    );
    expect(matches).toEqual(['Ben']);
  });

  it('adds a match as a chip and clears the search', async () => {
    await mount();
    search('be');
    act(() => button('Ben').click());
    expect(chips()).toEqual(['Ana', 'Ben']);
    expect(host.querySelector<HTMLInputElement>('input[name="people"]')!.value).toBe('');
  });

  it('removes a chip', async () => {
    await mount();
    act(() => button('Remove Ana').click());
    expect(chips()).toEqual([]);
    expect(host.textContent).toContain('Not shared with anyone by name.');
  });

  it("offers the owner's groups, unticked until shared", async () => {
    await mount();
    expect([group('crew').checked, group('pit').checked]).toEqual([false, false]);
  });

  it('marks a shared group the owner has left, which can only be unticked', async () => {
    await mount();
    const alumni = group('alumni');
    expect(alumni.checked).toBe(true);
    expect(alumni.closest('label')?.textContent).toContain('(not in your groups)');
    act(() => alumni.click());
    expect(group('alumni').disabled).toBe(true);
  });

  it('keeps Save off until something changes', async () => {
    await mount();
    expect(button('Save').disabled).toBe(true);
    act(() => group('crew').click());
    expect(button('Save').disabled).toBe(false);
  });

  it('saves the people and groups, then closes', async () => {
    await mount();
    act(() => group('crew').click());
    await act(async () => button('Save').click());
    await settle();
    expect(save).toHaveBeenCalledWith({ userIds: [2], groups: ['alumni', 'crew'] });
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open with the error when saving fails', async () => {
    save.mockResolvedValue({ ok: false, message: 'You are not in group "pit"' });
    await mount();
    act(() => group('pit').click());
    await act(async () => button('Save').click());
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('You are not in group "pit"');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says why when the people cannot be read', async () => {
    current.listUsers.mockRejectedValue(new TypeError('Failed to fetch'));
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });

  it('closes on Cancel', async () => {
    await mount();
    act(() => button('Cancel').click());
    expect(onClose).toHaveBeenCalled();
  });
});
