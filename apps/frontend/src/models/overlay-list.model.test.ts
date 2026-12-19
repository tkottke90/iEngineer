import type { OverlayListItem, OverlayMeta } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { OverlayList, overlayError, parseShow, shown, type OverlayApi } from './overlay-list.model';
import { OWNED, mine } from '@/testing/ownership';

function item(slug: string, over: Partial<OverlayListItem> = {}): OverlayListItem {
  return {
    slug,
    name: slug,
    width: null,
    height: null,
    live: true,
    pollMs: 1000,
    updatedAt: 1,
    files: 2,
    stylePath: null,
    styleName: null,
    owner: OWNED.owner,
    access: 'owner',
    path: mine(slug),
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
    updatedAt: 1,
    ...OWNED,
    ...over,
  };
}

function api(over: Partial<OverlayApi> = {}): OverlayApi {
  return {
    listOverlays: vi.fn().mockResolvedValue([item('board')]),
    createOverlay: vi.fn().mockResolvedValue(meta('board')),
    duplicateOverlay: vi.fn().mockResolvedValue(meta('board-copy')),
    deleteOverlay: vi.fn().mockResolvedValue(undefined),
    setOverlayLive: vi.fn().mockResolvedValue(meta('board', { live: false, updatedAt: 9 })),
    ...over,
  };
}

describe('OverlayList', () => {
  it('starts loading with no overlays', () => {
    const list = new OverlayList(api());
    expect(list.status.value).toBe('loading');
    expect(list.items.value).toEqual([]);
  });

  it('holds the overlays once loaded', async () => {
    const list = new OverlayList(api());
    await list.load();
    expect(list.status.value).toBe('ready');
    expect(list.items.value.map((o) => o.slug)).toEqual(['board']);
  });

  it('is ready with an empty list when there are no overlays', async () => {
    const list = new OverlayList(api({ listOverlays: vi.fn().mockResolvedValue([]) }));
    await list.load();
    expect(list.status.value).toBe('ready');
    expect(list.items.value).toEqual([]);
  });

  it('says why when the list cannot be read', async () => {
    const list = new OverlayList(
      api({ listOverlays: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) }),
    );
    await list.load();
    expect(list.status.value).toBe('error');
    expect(list.error.value).toBe("Couldn't reach the server");
  });

  it('loads again after an error and clears it', async () => {
    const listOverlays = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue([item('board')]);
    const list = new OverlayList(api({ listOverlays }));
    await list.load();
    await list.load();
    expect(list.status.value).toBe('ready');
    expect(list.error.value).toBeNull();
  });

  it('returns the new overlay when one is created', async () => {
    const list = new OverlayList(api());
    await expect(
      list.create({ slug: 'board', name: 'Board', width: null, height: null }),
    ).resolves.toEqual({
      ok: true,
      value: meta('board'),
    });
  });

  it('returns why a create failed', async () => {
    const error = new ApiError(409, 'x', 'exists', 'Overlay "board" already exists');
    const list = new OverlayList(api({ createOverlay: vi.fn().mockRejectedValue(error) }));
    await expect(
      list.create({ slug: 'board', name: 'Board', width: null, height: null }),
    ).resolves.toEqual({
      ok: false,
      message: 'That slug is already used',
    });
  });

  it('reloads the list after a duplicate', async () => {
    const listOverlays = vi
      .fn()
      .mockResolvedValueOnce([item('board')])
      .mockResolvedValue([item('board'), item('board-copy')]);
    const list = new OverlayList(api({ listOverlays }));
    await list.load();
    await list.duplicate(mine('board'), { newSlug: 'board-copy', newName: 'Board (copy)' });
    expect(list.items.value.map((o) => o.slug)).toEqual(['board', 'board-copy']);
  });

  it('reloads the list after a delete', async () => {
    const listOverlays = vi
      .fn()
      .mockResolvedValueOnce([item('board')])
      .mockResolvedValue([]);
    const list = new OverlayList(api({ listOverlays }));
    await list.load();
    await expect(list.remove(mine('board'))).resolves.toEqual({ ok: true, value: undefined });
    expect(list.items.value).toEqual([]);
  });

  it('keeps the list when a delete fails', async () => {
    const listOverlays = vi.fn().mockResolvedValue([item('board')]);
    const deleteOverlay = vi
      .fn()
      .mockRejectedValue(new ApiError(503, 'x', 'unavailable', 'The database is unavailable'));
    const list = new OverlayList(api({ listOverlays, deleteOverlay }));
    await list.load();
    await expect(list.remove(mine('board'))).resolves.toEqual({
      ok: false,
      message: 'The database is unavailable',
    });
    expect(listOverlays).toHaveBeenCalledOnce();
  });

  it("updates one overlay's live flag in place from the answer", async () => {
    const list = new OverlayList(
      api({ listOverlays: vi.fn().mockResolvedValue([item('board'), item('lower')]) }),
    );
    await list.load();
    await list.setLive(mine('board'), false);
    expect(list.items.value.map((o) => [o.slug, o.live, o.updatedAt])).toEqual([
      ['board', false, 9],
      ['lower', true, 1],
    ]);
  });

  it('leaves the live flag and returns why when the change fails', async () => {
    const setOverlayLive = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const list = new OverlayList(api({ setOverlayLive }));
    await list.load();
    await expect(list.setLive(mine('board'), false)).resolves.toEqual({
      ok: false,
      message: "Couldn't reach the server",
    });
    expect(list.items.value[0].live).toBe(true);
  });
});

describe('overlayError', () => {
  it('words a taken slug', () => {
    expect(overlayError(new ApiError(409, 'x', 'exists', 'Overlay "a" already exists'))).toBe(
      'That slug is already used',
    );
  });

  it("uses the server's message otherwise", () => {
    expect(
      overlayError(new ApiError(400, 'x', 'invalid', 'width must be between 1 and 7680')),
    ).toBe('width must be between 1 and 7680');
  });

  it('words a missing overlay without a message', () => {
    expect(overlayError(new ApiError(404, 'x'))).toBe('That overlay no longer exists');
  });

  it('words a network failure', () => {
    expect(overlayError(new TypeError('Failed to fetch'))).toBe("Couldn't reach the server");
  });
});

describe('shown', () => {
  const MINE = item('mine');
  const THEIRS = item('theirs', { access: 'viewer' });

  it('keeps every item for all', () => {
    expect(shown([MINE, THEIRS], 'all')).toEqual([MINE, THEIRS]);
  });

  it("keeps the caller's own items for mine", () => {
    expect(shown([MINE, THEIRS], 'mine')).toEqual([MINE]);
  });

  it('keeps the items shared with the caller for shared', () => {
    expect(shown([MINE, THEIRS], 'shared')).toEqual([THEIRS]);
  });
});

describe('parseShow', () => {
  it('reads mine and shared', () => {
    expect([parseShow('mine'), parseShow('shared')]).toEqual(['mine', 'shared']);
  });

  it('reads anything else as all', () => {
    expect([parseShow(undefined), parseShow('everything'), parseShow(['mine'])]).toEqual([
      'all',
      'all',
      'all',
    ]);
  });
});
