import '@tkottke90/theme-hexagon-tactical';
import type { OverlayListItem, OverlayMeta } from '@iracing-engineer/types';
import type { ThemeInput } from '@tkottke90/theme-hexagon-tactical';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import * as service from '@/services/overlays.service';
import { StreamOverlays } from './overlays';
import { OWNED, THEM, mine, theirs } from '@/testing/ownership';

vi.mock('@/services/overlays.service', () => ({
  listOverlays: vi.fn(),
  createOverlay: vi.fn(),
  duplicateOverlay: vi.fn(),
  deleteOverlay: vi.fn(),
  setOverlayLive: vi.fn(),
  setOverlayViewers: vi.fn(),
  getOverlay: vi.fn(),
  getOverlayUrl: vi.fn(),
  resetOverlayUrl: vi.fn(),
  overlayFileUrl: (path: string, file: string) => `/api/v1/overlays/${path}/raw/${file}`,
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
const nav = vi.hoisted(() => ({
  route: vi.fn(),
  params: {} as Record<string, string>,
  query: {} as Record<string, string>,
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/stream-control/overlays', query: nav.query }),
  useRoute: () => ({ params: nav.params, path: '', query: {} }),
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

function item(slug: string, name: string, over: Partial<OverlayListItem> = {}): OverlayListItem {
  return {
    slug,
    name,
    width: null,
    height: null,
    live: true,
    pollMs: 1000,
    updatedAt: Date.now() - 2 * HOUR,
    files: 2,
    path: mine(slug),
    stylePath: null,
    styleName: null,
    owner: OWNED.owner,
    access: 'owner',
    ...over,
  };
}

function meta(slug: string, over: Partial<OverlayMeta> = {}): OverlayMeta {
  return {
    id: 1,
    slug,
    path: mine(slug),
    name: slug,
    width: null,
    height: null,
    pollMs: 1000,
    live: true,
    stylePath: null,
    createdAt: 1,
    updatedAt: Date.now(),
    ...OWNED,
    ...over,
  };
}

const BOARD = item('board', 'Standings tower', {
  width: 400,
  height: 900,
  stylePath: mine('hex'),
  styleName: 'Hexagon',
  files: 6,
});
const LOWER = item('lower-third', 'Lower third', { live: false, files: 1 });

describe('Stream Control overlays', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    vi.resetAllMocks();
    api.listOverlays.mockResolvedValue([BOARD, LOWER]);
    nav.route.mockReset();
    nav.query = {};
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    vi.unstubAllGlobals();
  });

  // Requests chain several promises (a delete, then the reload): one macrotask lets them all settle.
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const mount = async () => {
    await act(async () => render(<StreamOverlays />, host));
    await settle();
  };
  const cards = () =>
    [...host.querySelectorAll('ul[aria-label="Overlays"] > li[aria-label]')] as HTMLLIElement[];
  const card = (name: string) => cards().find((c) => c.getAttribute('aria-label') === name)!;
  const button = (scope: ParentNode, text: string) =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
      | HTMLButtonElement
      | undefined;
  const dialog = () => host.querySelector('dialog[open]') as HTMLDialogElement | null;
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
    it('shows one card per overlay, sorted by name, after the New overlay card', async () => {
      await mount();
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual([
        'Lower third',
        'Standings tower',
      ]);
      expect(button(host, 'New overlay')).toBeDefined();
    });

    it("shows an overlay's link, slug, size, style, files and last update", async () => {
      await mount();
      const board = card('Standings tower');
      expect(board.querySelector('a')?.getAttribute('href')).toBe(
        `/stream-control/overlays/${mine('board')}`,
      );
      expect(board.textContent).toContain('board');
      expect(board.textContent).toContain('400 × 900 · Hexagon');
      expect(board.textContent).toContain('6 files · updated 2 hours ago');
    });

    it('says when an overlay has any size and no style', async () => {
      await mount();
      expect(card('Lower third').textContent).toContain('Any size · No style');
      expect(card('Lower third').textContent).toContain('1 file ·');
    });

    it('says how to start when there are no overlays', async () => {
      api.listOverlays.mockResolvedValue([]);
      await mount();
      expect(cards()).toEqual([]);
      expect(host.textContent).toContain(
        'No overlays yet: create one, then add it to OBS as a browser source.',
      );
    });

    it('says why the list could not be read, and retries', async () => {
      api.listOverlays.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await mount();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "Couldn't reach the server",
      );
      await act(async () => button(host, 'Retry')!.click());
      await settle();
      expect(api.listOverlays).toHaveBeenCalledTimes(2);
      expect(cards()).toHaveLength(2);
    });
  });

  describe('New overlay', () => {
    it('fills the slug from the name until the slug is edited', async () => {
      await mount();
      await act(async () => button(host, 'New overlay')!.click());
      await settle();
      await type('name', 'Fuel Gauge');
      expect((dialog()!.querySelector('input[name="slug"]') as HTMLInputElement).value).toBe(
        'fuel-gauge',
      );

      await type('slug', 'fuel');
      await type('name', 'Fuel Gauge v2');
      expect((dialog()!.querySelector('input[name="slug"]') as HTMLInputElement).value).toBe(
        'fuel',
      );
    });

    it('creates the overlay and opens it', async () => {
      api.createOverlay.mockResolvedValue(meta('fuel-gauge'));
      await mount();
      await act(async () => button(host, 'New overlay')!.click());
      await settle();
      await type('name', 'Fuel Gauge');
      await type('width', '400');
      await submit();
      expect(api.createOverlay).toHaveBeenCalledWith({
        slug: 'fuel-gauge',
        name: 'Fuel Gauge',
        width: 400,
        height: null,
      });
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/overlays/${mine('fuel-gauge')}`);
    });

    it('refuses a size out of range before sending anything', async () => {
      await mount();
      await act(async () => button(host, 'New overlay')!.click());
      await settle();
      await type('name', 'Fuel Gauge');
      await type('height', '5000');
      await submit();
      expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(
        'Height: a whole number from 1 to 4320',
      );
      expect(api.createOverlay).not.toHaveBeenCalled();
    });

    it('keeps the dialog open with the reason when the server refuses', async () => {
      api.createOverlay.mockRejectedValue(
        new ApiError(409, 'x', 'exists', 'Overlay "board" already exists'),
      );
      await mount();
      await act(async () => button(host, 'New overlay')!.click());
      await settle();
      await type('name', 'Board');
      await submit();
      expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(
        'That slug is already used',
      );
      expect((dialog()!.querySelector('input[name="name"]') as HTMLInputElement).value).toBe(
        'Board',
      );
      expect(nav.route).not.toHaveBeenCalled();
    });

    it('closes on Cancel', async () => {
      await mount();
      await act(async () => button(host, 'New overlay')!.click());
      await settle();
      await act(async () => button(dialog()!, 'Cancel')!.click());
      await settle();
      expect(dialog()).toBeNull();
    });
  });

  describe('Duplicate', () => {
    it('is prefilled with a copy name and a free slug', async () => {
      api.listOverlays.mockResolvedValue([BOARD, LOWER, item('board-copy', 'Old copy')]);
      await mount();
      await act(async () => button(card('Standings tower'), 'Duplicate')!.click());
      await settle();
      expect(dialog()!.getAttribute('aria-label')).toBe('Duplicate Standings tower');
      expect((dialog()!.querySelector('input[name="name"]') as HTMLInputElement).value).toBe(
        'Standings tower (copy)',
      );
      expect((dialog()!.querySelector('input[name="slug"]') as HTMLInputElement).value).toBe(
        'board-copy-2',
      );
      expect(dialog()!.querySelector('input[name="width"]')).toBeNull();
    });

    it('copies the overlay, closes and shows the copy', async () => {
      api.duplicateOverlay.mockResolvedValue(meta('board-copy'));
      await mount();
      api.listOverlays.mockResolvedValue([
        BOARD,
        LOWER,
        item('board-copy', 'Standings tower (copy)'),
      ]);
      await act(async () => button(card('Standings tower'), 'Duplicate')!.click());
      await settle();
      await submit();
      expect(api.duplicateOverlay).toHaveBeenCalledWith(mine('board'), {
        newSlug: 'board-copy',
        newName: 'Standings tower (copy)',
      });
      expect(dialog()).toBeNull();
      expect(cards().map((c) => c.getAttribute('aria-label'))).toContain('Standings tower (copy)');
      expect(nav.route).not.toHaveBeenCalled();
    });
  });

  describe('Delete', () => {
    it('asks first, naming the overlay, with Cancel focused', async () => {
      await mount();
      await act(async () => button(card('Standings tower'), 'Delete')!.click());
      await settle();
      expect(dialog()!.textContent).toContain('Delete Standings tower and all its files?');
      expect(button(dialog()!, 'Cancel')!.hasAttribute('autofocus')).toBe(true);
    });

    it('keeps the overlay on Cancel', async () => {
      await mount();
      await act(async () => button(card('Standings tower'), 'Delete')!.click());
      await settle();
      await act(async () => button(dialog()!, 'Cancel')!.click());
      await settle();
      expect(api.deleteOverlay).not.toHaveBeenCalled();
      expect(dialog()).toBeNull();
    });

    it('deletes the overlay and its card', async () => {
      api.deleteOverlay.mockResolvedValue(undefined);
      await mount();
      api.listOverlays.mockResolvedValue([LOWER]);
      await act(async () => button(card('Standings tower'), 'Delete')!.click());
      await settle();
      await act(async () => button(dialog()!, 'Delete')!.click());
      await settle();
      expect(api.deleteOverlay).toHaveBeenCalledWith(mine('board'));
      expect(dialog()).toBeNull();
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Lower third']);
    });

    it('keeps the dialog open with the reason when the delete fails', async () => {
      api.deleteOverlay.mockRejectedValue(
        new ApiError(503, 'x', 'unavailable', 'The database is unavailable'),
      );
      await mount();
      await act(async () => button(card('Standings tower'), 'Delete')!.click());
      await settle();
      await act(async () => button(dialog()!, 'Delete')!.click());
      await settle();
      expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(
        'The database is unavailable',
      );
    });
  });

  describe('Copy URL', () => {
    it("copies the overlay's OBS URL and says so", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      api.getOverlayUrl.mockResolvedValue({
        path: `/o/${mine('board')}/${'K'.repeat(22)}/`,
        url: null,
      });
      await mount();
      await act(async () => button(card('Standings tower'), 'Copy URL')!.click());
      await settle();
      expect(api.getOverlayUrl).toHaveBeenCalledWith(mine('board'));
      expect(writeText).toHaveBeenCalledWith(
        `${location.origin}/o/${mine('board')}/${'K'.repeat(22)}/`,
      );
      expect(button(card('Standings tower'), 'Copied')).toBeDefined();
    });

    it('shows the URL when it cannot be copied', async () => {
      vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
      document.execCommand = vi.fn().mockReturnValue(false);
      api.getOverlayUrl.mockResolvedValue({
        path: `/o/${mine('board')}/${'K'.repeat(22)}/`,
        url: null,
      });
      await mount();
      await act(async () => button(card('Standings tower'), 'Copy URL')!.click());
      await settle();
      expect(card('Standings tower').querySelector('[role="alert"]')?.textContent).toBe(
        `Copy failed. The URL is ${location.origin}/o/${mine('board')}/${'K'.repeat(22)}/`,
      );
    });

    it('copies the full URL at the public address when the server gives one', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      const full = `https://iengineer.example.com/o/${mine('board')}/${'K'.repeat(22)}/`;
      api.getOverlayUrl.mockResolvedValue({
        path: `/o/${mine('board')}/${'K'.repeat(22)}/`,
        url: full,
      });
      await mount();
      await act(async () => button(card('Standings tower'), 'Copy URL')!.click());
      await settle();
      expect(writeText).toHaveBeenCalledWith(full);
    });

    it('asks the server for no URL until Copy URL is pressed', async () => {
      await mount();
      expect(api.getOverlayUrl).not.toHaveBeenCalled();
    });
  });

  describe('Live', () => {
    const toggle = (name: string) => card(name).querySelector('theme-input') as ThemeInput;

    it("turns an overlay's live data off", async () => {
      api.setOverlayLive.mockResolvedValue(meta('board', { live: false }));
      await mount();
      await toggle('Standings tower').updateComplete;
      await act(async () => toggle('Standings tower').click());
      await settle();
      expect(api.setOverlayLive).toHaveBeenCalledWith(mine('board'), false);
      expect(toggle('Standings tower').checked).toBe(false);
    });

    it('is disabled while saving', async () => {
      api.setOverlayLive.mockReturnValue(new Promise(() => {}));
      await mount();
      await toggle('Standings tower').updateComplete;
      await act(async () => toggle('Standings tower').click());
      await settle();
      expect(toggle('Standings tower').disabled).toBe(true);
    });

    it('flips back and says why when the change fails', async () => {
      api.setOverlayLive.mockRejectedValue(new TypeError('Failed to fetch'));
      await mount();
      await toggle('Standings tower').updateComplete;
      await act(async () => toggle('Standings tower').click());
      await settle();
      expect(toggle('Standings tower').checked).toBe(true);
      expect(card('Standings tower').querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn't reach the server",
      );
    });
  });

  describe('ownership', () => {
    const THEIRS = item('their-tag', 'Their tag', {
      owner: THEM,
      access: 'viewer',
      path: theirs('their-tag'),
    });
    const filter = (label: string) =>
      [
        ...host.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Show"] button'),
      ].find((b) => b.textContent === label)!;

    beforeEach(() => {
      api.listOverlays.mockResolvedValue([BOARD, THEIRS]);
    });

    it('shows every overlay with All pressed by default', async () => {
      await mount();
      expect(filter('All').getAttribute('aria-pressed')).toBe('true');
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual([
        'Standings tower',
        'Their tag',
      ]);
    });

    it('keeps the filter in the URL', async () => {
      await mount();
      await act(async () => filter('Mine').click());
      expect(nav.route).toHaveBeenCalledWith('/stream-control/overlays?show=mine', true);
      await act(async () => filter('All').click());
      expect(nav.route).toHaveBeenLastCalledWith('/stream-control/overlays', true);
    });

    it("shows only the caller's own overlays for ?show=mine", async () => {
      nav.query = { show: 'mine' };
      await mount();
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Standings tower']);
      expect(filter('Mine').getAttribute('aria-pressed')).toBe('true');
    });

    it('shows only overlays shared with the caller for ?show=shared', async () => {
      nav.query = { show: 'shared' };
      await mount();
      expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Their tag']);
    });

    it('says when nothing is shared with the caller', async () => {
      nav.query = { show: 'shared' };
      api.listOverlays.mockResolvedValue([BOARD]);
      await mount();
      expect(host.textContent).toContain('No overlays are shared with you.');
    });

    it("shows who shares a viewer's overlay, with Make a copy and no owner actions", async () => {
      await mount();
      const theirs = card('Their tag');
      expect(theirs.textContent).toContain('Shared by Ana');
      expect(button(theirs, 'Make a copy')).toBeDefined();
      expect(button(theirs, 'Copy URL')).toBeDefined();
      expect([
        button(theirs, 'Delete'),
        button(theirs, 'Share'),
        button(theirs, 'Duplicate'),
      ]).toEqual([undefined, undefined, undefined]);
      expect(theirs.querySelector('theme-input')).toBeNull();
    });

    it('gives the owner Share', async () => {
      await mount();
      expect(button(card('Standings tower'), 'Share')).toBeDefined();
      expect(card('Standings tower').textContent).not.toContain('Shared by');
    });

    it("opens the viewer's copy in the editor", async () => {
      api.duplicateOverlay.mockResolvedValue(meta('their-tag-copy'));
      await mount();
      await act(async () => button(card('Their tag'), 'Make a copy')!.click());
      expect(dialog()!.getAttribute('aria-label')).toBe('Copy Their tag');
      await submit();
      expect(api.duplicateOverlay).toHaveBeenCalledWith(theirs('their-tag'), {
        newSlug: 'their-tag-copy',
        newName: 'Their tag (copy)',
      });
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/overlays/${mine('their-tag-copy')}`);
    });

    it('opens the share dialog with the current viewers', async () => {
      api.getOverlay.mockResolvedValue({
        meta: meta('board', { viewers: { users: [THEM], groups: [] } }),
        files: [],
        styles: [],
      });
      await mount();
      await act(async () => button(card('Standings tower'), 'Share')!.click());
      await settle();
      expect(dialog()!.getAttribute('aria-label')).toBe('Share Standings tower');
      expect(api.getOverlay).toHaveBeenCalledWith(mine('board'));
      expect(dialog()!.querySelector('ul[aria-label="Shared with"]')?.textContent).toContain('Ana');
    });

    it('saves the viewers through the overlay API', async () => {
      api.getOverlay.mockResolvedValue({ meta: meta('board'), files: [], styles: [] });
      api.setOverlayViewers.mockResolvedValue(meta('board'));
      await mount();
      await act(async () => button(card('Standings tower'), 'Share')!.click());
      await settle();
      await act(async () =>
        dialog()!.querySelector<HTMLInputElement>('input[value="crew"]')!.click(),
      );
      await submit();
      expect(api.setOverlayViewers).toHaveBeenCalledWith(mine('board'), {
        userIds: [],
        groups: ['crew'],
      });
      expect(dialog()).toBeNull();
    });
  });
});
