import type { StyleListItem, StyleMeta } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import * as service from '@/services/styles.service';
import { StreamStyles } from './styles';
import { OWNED, THEM, mine, theirs } from '@/testing/ownership';

vi.mock('@/services/styles.service', () => ({
  listStyles: vi.fn(),
  createStyle: vi.fn(),
  duplicateStyle: vi.fn(),
  deleteStyle: vi.fn(),
  setStyleViewers: vi.fn(),
  getStyle: vi.fn(),
  styleFileUrl: (path: string, file: string) => `/api/v1/styles/${path}/raw/${file}`,
}));
vi.mock('@/services/user.service', async () => {
  const { signal } = await import('@preact/signals');
  const { User } = await import('@/models/user.model');
  const me = new User({ id: 1, sub: 's', displayName: 'Me', email: null, groups: ['crew'] });
  return {
    useCurrentUser: () => signal(me),
    listUsers: () => Promise.resolve([{ id: 2, displayName: 'Ana' }]),
  };
});
const nav = vi.hoisted(() => ({ route: vi.fn(), query: {} as Record<string, string> }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/stream-control/styles', query: nav.query }),
  useRoute: () => ({ params: {}, path: '', query: {} }),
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
      <header>{subHeader}</header>
      <main>{children}</main>
    </div>
  ),
}));

const api = vi.mocked(service);
const HOUR = 60 * 60 * 1000;

function item(slug: string, name: string, over: Partial<StyleListItem> = {}): StyleListItem {
  return {
    slug,
    name,
    files: 1,
    bytes: 512,
    updatedAt: Date.now() - 2 * HOUR,
    usedBy: [],
    owner: OWNED.owner,
    access: 'owner',
    path: mine(slug),
    ...over,
  };
}

function meta(slug: string): StyleMeta {
  return {
    id: 1,
    slug,
    path: mine(slug),
    name: slug,
    createdAt: 1,
    updatedAt: Date.now(),
    ...OWNED,
  };
}

const HEX = item('hex', 'Hexagon', {
  files: 3,
  bytes: 41_000,
  usedBy: [
    { path: mine('board'), name: 'Standings tower' },
    { path: mine('lower-third'), name: 'Lower third' },
  ],
});
const PLAIN = item('plain', 'Plain');

describe('Stream Control styles', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    vi.resetAllMocks();
    api.listStyles.mockResolvedValue([PLAIN, HEX]);
    nav.query = {};
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const mount = async () => {
    await act(async () => render(<StreamStyles />, host));
    await settle();
  };
  const cards = () =>
    [...host.querySelectorAll('ul[aria-label="Styles"] > li[aria-label]')] as HTMLLIElement[];
  const card = (name: string) => cards().find((c) => c.getAttribute('aria-label') === name)!;
  const button = (scope: ParentNode, text: string) =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
      | HTMLButtonElement
      | undefined;
  const dialog = () => host.querySelector('dialog[open]') as HTMLDialogElement | null;
  const press = async (el: HTMLElement | undefined) => {
    await act(async () => el?.click());
    await settle();
  };
  const type = async (field: string, value: string) => {
    const input = dialog()!.querySelector(`input[name="${field}"]`) as HTMLInputElement;
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => dialog()!.querySelector('form')!.requestSubmit());
    await settle();
  };

  describe('the cards', () => {
    it('lists the styles by name after the New style card', async () => {
      await mount();
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Hexagon', 'Plain']);
      expect(host.querySelector('ul[aria-label="Styles"] > li:first-child')?.textContent).toContain(
        'New style',
      );
    });

    it("links a style's name to its editor and shows its slug", async () => {
      await mount();
      const link = card('Hexagon').querySelector('a') as HTMLAnchorElement;
      expect(link.textContent).toBe('Hexagon');
      expect(link.getAttribute('href')).toBe(`/stream-control/styles/${mine('hex')}`);
      expect(card('Hexagon').textContent).toContain('hex');
    });

    it('links each overlay that uses the style to its editor', async () => {
      await mount();
      const used = [...card('Hexagon').querySelectorAll('a')]
        .slice(1)
        .map((a) => [a.textContent, a.getAttribute('href')]);
      expect(used).toEqual([
        ['Standings tower', `/stream-control/overlays/${mine('board')}`],
        ['Lower third', `/stream-control/overlays/${mine('lower-third')}`],
      ]);
    });

    it('says Not used when no overlay uses the style', async () => {
      await mount();
      expect(card('Plain').textContent).toContain('Not used');
    });

    it('shows the files, their size and when the style changed', async () => {
      await mount();
      expect(card('Hexagon').textContent).toContain('3 files · 40.0 KB · updated 2 hours ago');
      expect(card('Plain').textContent).toContain('1 file · 512 B');
    });

    it('says how to start when there are no styles', async () => {
      api.listStyles.mockResolvedValue([]);
      await mount();
      expect(host.textContent).toContain(
        'No styles yet: create one, then attach it to an overlay in its Settings.',
      );
    });

    it('says why the list could not be read, and retries', async () => {
      api.listStyles.mockRejectedValueOnce(new TypeError('offline'));
      await mount();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "Couldn't reach the server",
      );
      await press(button(host, 'Retry'));
      expect(cards()).toHaveLength(2);
    });
  });

  describe('New style', () => {
    it('creates a style with a slug from its name and opens its editor', async () => {
      api.createStyle.mockResolvedValue(meta('team-colours'));
      await mount();
      await press(button(host, 'New style'));
      expect(dialog()?.querySelector('input[name="width"]')).toBeNull();
      await type('name', 'Team colours');
      await submit();
      expect(api.createStyle).toHaveBeenCalledWith({ slug: 'team-colours', name: 'Team colours' });
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/styles/${mine('team-colours')}`);
    });

    it('asks for a name', async () => {
      await mount();
      await press(button(host, 'New style'));
      await type('name', ' ');
      await submit();
      expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe('Give the style a name');
      expect(api.createStyle).not.toHaveBeenCalled();
    });
  });

  describe('Duplicate', () => {
    it('offers a copy with a free slug, and adds it', async () => {
      api.duplicateStyle.mockResolvedValue(meta('hex-copy'));
      await mount();
      await press(button(card('Hexagon'), 'Duplicate'));
      expect((dialog()!.querySelector('input[name="name"]') as HTMLInputElement).value).toBe(
        'Hexagon (copy)',
      );
      expect((dialog()!.querySelector('input[name="slug"]') as HTMLInputElement).value).toBe(
        'hex-copy',
      );
      api.listStyles.mockResolvedValue([PLAIN, HEX, item('hex-copy', 'Hexagon (copy)')]);
      await submit();
      expect(api.duplicateStyle).toHaveBeenCalledWith(mine('hex'), {
        newSlug: 'hex-copy',
        newName: 'Hexagon (copy)',
      });
      expect(dialog()).toBeNull();
      expect(cards()).toHaveLength(3);
    });
  });

  describe('Delete', () => {
    it('asks first, and Cancel keeps the style', async () => {
      await mount();
      await press(button(card('Plain'), 'Delete'));
      expect(dialog()?.textContent).toContain('Delete Plain and all its files?');
      await press(button(dialog()!, 'Cancel'));
      expect(api.deleteStyle).not.toHaveBeenCalled();
      expect(cards()).toHaveLength(2);
    });

    it('deletes the style', async () => {
      api.deleteStyle.mockResolvedValue(undefined);
      await mount();
      await press(button(card('Plain'), 'Delete'));
      api.listStyles.mockResolvedValue([HEX]);
      await press(button(dialog()!, 'Delete'));
      expect(api.deleteStyle).toHaveBeenCalledWith(mine('plain'));
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Hexagon']);
    });

    it('shows the refusal when overlays use the style, keeping it', async () => {
      const message =
        'Style "hex" is used by Standings tower, Lower third. Detach it from those overlays first.';
      api.deleteStyle.mockRejectedValue(new ApiError(409, 'x', 'in_use', message));
      await mount();
      await press(button(card('Hexagon'), 'Delete'));
      await press(button(dialog()!, 'Delete'));
      expect(dialog()?.textContent).toContain(message);
      expect(cards()).toHaveLength(2);
    });
  });

  describe('ownership', () => {
    const THEIRS = item('team', 'Team colours', {
      owner: THEM,
      access: 'viewer',
      path: theirs('team'),
    });

    beforeEach(() => {
      api.listStyles.mockResolvedValue([HEX, THEIRS]);
    });

    it('shows only styles shared with the caller for ?show=shared', async () => {
      nav.query = { show: 'shared' };
      await mount();
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Team colours']);
    });

    it('says when the caller owns no styles', async () => {
      nav.query = { show: 'mine' };
      api.listStyles.mockResolvedValue([THEIRS]);
      await mount();
      expect(host.textContent).toContain('You own no styles.');
    });

    it("shows who shares a viewer's style, with Make a copy and no owner actions", async () => {
      await mount();
      const theirs = card('Team colours');
      expect(theirs.textContent).toContain('Shared by Ana');
      expect([
        button(theirs, 'Make a copy') !== undefined,
        button(theirs, 'Delete'),
        button(theirs, 'Share'),
      ]).toEqual([true, undefined, undefined]);
    });

    it("opens the viewer's copy in the style editor", async () => {
      api.duplicateStyle.mockResolvedValue(meta('team-copy'));
      await mount();
      await press(button(card('Team colours'), 'Make a copy'));
      await submit();
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/styles/${mine('team-copy')}`);
    });

    it('saves the viewers through the style API', async () => {
      api.getStyle.mockResolvedValue({ meta: meta('hex'), files: [], overlays: [] });
      api.setStyleViewers.mockResolvedValue(meta('hex'));
      await mount();
      await press(button(card('Hexagon'), 'Share'));
      await act(async () =>
        dialog()!.querySelector<HTMLInputElement>('input[value="crew"]')!.click(),
      );
      await submit();
      expect(api.setStyleViewers).toHaveBeenCalledWith(mine('hex'), {
        userIds: [],
        groups: ['crew'],
      });
    });
  });
});
