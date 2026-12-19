import type { StyleListItem, StyleMeta } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { StyleList, type StyleApi } from './style-list.model';
import { OWNED, mine } from '@/testing/ownership';

function item(slug: string, over: Partial<StyleListItem> = {}): StyleListItem {
  return {
    slug,
    path: mine(slug),
    name: slug,
    files: 1,
    bytes: 120,
    updatedAt: 1,
    usedBy: [],
    owner: OWNED.owner,
    access: 'owner',
    ...over,
  };
}

function meta(slug: string): StyleMeta {
  return { id: 1, slug, path: mine(slug), name: slug, createdAt: 1, updatedAt: 1, ...OWNED };
}

function api(over: Partial<StyleApi> = {}): StyleApi {
  return {
    listStyles: vi.fn().mockResolvedValue([item('hex')]),
    createStyle: vi.fn().mockResolvedValue(meta('hex')),
    duplicateStyle: vi.fn().mockResolvedValue(meta('hex-copy')),
    deleteStyle: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

describe('StyleList', () => {
  it('starts loading with no styles', () => {
    const list = new StyleList(api());
    expect(list.status.value).toBe('loading');
    expect(list.items.value).toEqual([]);
  });

  it('holds the styles once loaded', async () => {
    const list = new StyleList(api());
    await list.load();
    expect(list.status.value).toBe('ready');
    expect(list.items.value.map((s) => s.slug)).toEqual(['hex']);
  });

  it('says why the list could not be read, keeping what it had', async () => {
    const listStyles = vi
      .fn()
      .mockResolvedValueOnce([item('hex')])
      .mockRejectedValueOnce(new TypeError('offline'));
    const list = new StyleList(api({ listStyles }));
    await list.load();
    await list.load();
    expect(list.status.value).toBe('error');
    expect(list.error.value).toBe("Couldn't reach the server");
    expect(list.items.value.map((s) => s.slug)).toEqual(['hex']);
  });

  it('creates a style and answers it', async () => {
    const stub = api();
    const outcome = await new StyleList(stub).create({ slug: 'hex', name: 'Hexagon' });
    expect(stub.createStyle).toHaveBeenCalledWith({ slug: 'hex', name: 'Hexagon' });
    expect(outcome).toEqual({ ok: true, value: meta('hex') });
  });

  it('says a slug is taken', async () => {
    const stub = api({
      createStyle: vi
        .fn()
        .mockRejectedValue(new ApiError(409, 'x', 'exists', 'Style "hex" already exists')),
    });
    expect(await new StyleList(stub).create({ slug: 'hex', name: 'Hexagon' })).toEqual({
      ok: false,
      message: 'That slug is already used',
    });
  });

  it('duplicates a style and reloads the list', async () => {
    const listStyles = vi
      .fn()
      .mockResolvedValueOnce([item('hex')])
      .mockResolvedValueOnce([item('hex'), item('hex-copy')]);
    const stub = api({ listStyles });
    const list = new StyleList(stub);
    await list.load();
    await list.duplicate(mine('hex'), { newSlug: 'hex-copy', newName: 'hex (copy)' });
    expect(stub.duplicateStyle).toHaveBeenCalledWith(mine('hex'), {
      newSlug: 'hex-copy',
      newName: 'hex (copy)',
    });
    expect(list.items.value.map((s) => s.slug)).toEqual(['hex', 'hex-copy']);
  });

  it('deletes a style and reloads the list', async () => {
    const listStyles = vi
      .fn()
      .mockResolvedValueOnce([item('hex')])
      .mockResolvedValueOnce([]);
    const stub = api({ listStyles });
    const list = new StyleList(stub);
    await list.load();
    expect(await list.remove(mine('hex'))).toEqual({ ok: true, value: undefined });
    expect(list.items.value).toEqual([]);
  });

  it('keeps a style an overlay uses, with the message naming the overlays', async () => {
    const refusal = new ApiError(
      409,
      'x',
      'in_use',
      'Style "hex" is used by Driver tag. Detach it from those overlays first.',
    );
    const stub = api({ deleteStyle: vi.fn().mockRejectedValue(refusal) });
    const list = new StyleList(stub);
    await list.load();
    expect(await list.remove(mine('hex'))).toEqual({
      ok: false,
      message: 'Style "hex" is used by Driver tag. Detach it from those overlays first.',
    });
    expect(stub.listStyles).toHaveBeenCalledTimes(1);
    expect(list.items.value.map((s) => s.slug)).toEqual(['hex']);
  });

  it('says a style that is gone no longer exists', async () => {
    const stub = api({ deleteStyle: vi.fn().mockRejectedValue(new ApiError(404, 'x')) });
    expect(await new StyleList(stub).remove('gone')).toEqual({
      ok: false,
      message: 'That style no longer exists',
    });
  });
});
