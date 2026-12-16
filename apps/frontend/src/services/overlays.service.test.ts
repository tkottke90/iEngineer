import { describe, expect, it, vi } from 'vitest';
import {
  createOverlay,
  deleteOverlay,
  duplicateOverlay,
  listOverlays,
  setOverlayLive,
  type Requester,
} from './overlays.service';

const META = { id: 1, slug: 'board', name: 'Board', width: null, height: null, pollMs: 1000, live: true, styleSlug: null, createdAt: 1, updatedAt: 2 };

/** A stub request that resolves `value`; a mock, typed as the generic requester it stands in for. */
function requester(value: unknown) {
  const fn = vi.fn().mockResolvedValue(value);
  return fn as typeof fn & Requester;
}

describe('overlay requests', () => {
  it('lists the overlays', async () => {
    const send = requester({ overlays: [{ slug: 'board' }] });
    await expect(listOverlays(send)).resolves.toEqual([{ slug: 'board' }]);
    expect(send).toHaveBeenCalledWith('GET', '/api/v1/overlays');
  });

  it('creates an overlay with its slug, name and size', async () => {
    const send = requester(META);
    const input = { slug: 'board', name: 'Board', width: 400, height: null };
    await expect(createOverlay(input, send)).resolves.toEqual(META);
    expect(send).toHaveBeenCalledWith('POST', '/api/v1/overlays', input);
  });

  it('duplicates an overlay under a new slug and name', async () => {
    const send = requester(META);
    await duplicateOverlay('board', { newSlug: 'board-copy', newName: 'Board (copy)' }, send);
    expect(send).toHaveBeenCalledWith('POST', '/api/v1/overlays/board/duplicate', {
      newSlug: 'board-copy',
      newName: 'Board (copy)',
    });
  });

  it('deletes an overlay', async () => {
    const send = requester(undefined);
    await expect(deleteOverlay('board', send)).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledWith('DELETE', '/api/v1/overlays/board');
  });

  it("turns an overlay's live data off", async () => {
    const send = requester(META);
    await setOverlayLive('board', false, send);
    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/overlays/board', { live: false });
  });

  it('encodes the slug in the path', async () => {
    const send = requester(undefined);
    await deleteOverlay('a/b', send);
    expect(send).toHaveBeenCalledWith('DELETE', '/api/v1/overlays/a%2Fb');
  });
});
