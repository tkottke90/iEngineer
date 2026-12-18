import { describe, expect, it, vi } from 'vitest';
import {
  createOverlay,
  deleteFile,
  deleteOverlay,
  duplicateOverlay,
  getOverlay,
  getOverlayUrl,
  overlayFileUrl,
  listOverlays,
  previewOverlay,
  readOverlayData,
  renameFile,
  resetOverlayUrl,
  saveFile,
  setOverlayLive,
  setOverlayViewers,
  updateSettings,
  uploadFiles,
  type Requester,
  listOverlayMetrics,
} from './overlays.service';

const META = {
  id: 1,
  slug: 'board',
  name: 'Board',
  width: null,
  height: null,
  pollMs: 1000,
  live: true,
  styleSlug: null,
  createdAt: 1,
  updatedAt: 2,
};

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

  it("replaces an overlay's viewers", async () => {
    const send = requester(META);
    await setOverlayViewers('board', { userIds: [2], groups: ['crew'] }, send);
    expect(send).toHaveBeenCalledWith('PUT', '/api/v1/overlays/board/viewers', {
      userIds: [2],
      groups: ['crew'],
    });
  });

  it("keeps the path's owner and slug as two segments, encoding each", async () => {
    const send = requester(undefined);
    await deleteOverlay('0123456789abcdef/a b', send);
    expect(send).toHaveBeenCalledWith('DELETE', '/api/v1/overlays/0123456789abcdef/a%20b');
  });

  it("asks for the caller's OBS URL", async () => {
    const answer = {
      path: '/o/0123456789abcdef/board/KKKK/',
      url: 'https://x.example/o/0123456789abcdef/board/KKKK/',
    };
    const send = requester(answer);
    await expect(getOverlayUrl('0123456789abcdef/board', send)).resolves.toEqual(answer);
    expect(send).toHaveBeenCalledWith('PUT', '/api/v1/overlays/0123456789abcdef/board/url');
  });

  it("resets the caller's OBS URL", async () => {
    const answer = { path: '/o/0123456789abcdef/board/NNNN/', url: null };
    const send = requester(answer);
    await expect(resetOverlayUrl('0123456789abcdef/board', send)).resolves.toEqual(answer);
    expect(send).toHaveBeenCalledWith('POST', '/api/v1/overlays/0123456789abcdef/board/url/reset');
  });

  it("names a saved file's raw URL for the editor", () => {
    expect(overlayFileUrl('0123456789abcdef/board', 'img/a b.png')).toBe(
      '/api/v1/overlays/0123456789abcdef/board/raw/img/a%20b.png',
    );
  });
});

describe('overlay editor requests', () => {
  it('reads an overlay with its files and styles', async () => {
    const send = requester({ meta: META, files: [], styles: [] });
    await getOverlay('board', send);
    expect(send).toHaveBeenCalledWith('GET', '/api/v1/overlays/board');
  });

  it('saves a file with its etag, keeping the slashes in its path', async () => {
    const send = requester({});
    await saveFile('board', 'partials/head er.njk', { content: 'x', expectedEtag: 'e1' }, send);
    expect(send).toHaveBeenCalledWith(
      'PUT',
      '/api/v1/overlays/board/files/partials/head%20er.njk',
      {
        content: 'x',
        expectedEtag: 'e1',
      },
    );
  });

  it('saves over a newer version when forced', async () => {
    const send = requester({});
    await saveFile('board', 'style.css', { content: 'x', expectedEtag: 'e1', force: true }, send);
    expect(send).toHaveBeenCalledWith('PUT', '/api/v1/overlays/board/files/style.css', {
      content: 'x',
      expectedEtag: 'e1',
      force: true,
    });
  });

  it('renames a file', async () => {
    const send = requester([]);
    await renameFile('board', 'a.css', 'b.css', send);
    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/overlays/board/files/a.css', {
      to: 'b.css',
    });
  });

  it('deletes a file', async () => {
    const send = requester([]);
    await deleteFile('board', 'a.css', send);
    expect(send).toHaveBeenCalledWith('DELETE', '/api/v1/overlays/board/files/a.css');
  });

  it('uploads files as repeated file fields, with an optional folder', async () => {
    const upload = vi.fn().mockResolvedValue({ saved: [] });
    const logo = new File(['png'], 'logo.png');
    const font = new File(['woff'], 'font.woff2');
    await uploadFiles('board', [logo, font], 'assets', upload as never);
    const [path, form] = upload.mock.calls[0] as [string, FormData];
    expect(path).toBe('/api/v1/overlays/board/files');
    expect(form.getAll('file').map((f) => (f as File).name)).toEqual(['logo.png', 'font.woff2']);
    expect(form.get('dir')).toBe('assets');
  });

  it('previews unsaved buffers, reusing the session when it has one', async () => {
    const send = requester({ id: 'p1', url: '/o/_preview/p1/', error: null });
    await previewOverlay('board', { 'index.njk': 'x' }, undefined, send);
    expect(send).toHaveBeenLastCalledWith('POST', '/api/v1/overlays/board/preview', {
      buffers: { 'index.njk': 'x' },
    });
    await previewOverlay('board', {}, 'p1', send);
    expect(send).toHaveBeenLastCalledWith('POST', '/api/v1/overlays/board/preview', {
      buffers: {},
      previewId: 'p1',
    });
  });

  it('changes settings', async () => {
    const send = requester(META);
    await updateSettings('board', { name: 'Board 2', width: null }, send);
    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/overlays/board', {
      name: 'Board 2',
      width: null,
    });
  });
});

describe('readOverlayData', () => {
  const stub = (response: Response) => vi.fn<typeof fetch>().mockResolvedValue(response);

  it('reads new data with its version', async () => {
    const f = stub(
      new Response(JSON.stringify({ dataVersion: 7, data: { race: { lap: 3 } } }), { status: 200 }),
    );
    await expect(readOverlayData('live', null, null, f)).resolves.toEqual({
      kind: 'data',
      data: { race: { lap: 3 } },
      version: 7,
    });
    expect(f).toHaveBeenCalledWith('/api/v1/overlays/_data', { cache: 'no-store' });
  });

  it("names the overlay being edited, so its owner's metrics come with the data", async () => {
    const f = stub(new Response(JSON.stringify({ dataVersion: 1, data: {} }), { status: 200 }));
    await readOverlayData('live', null, 'abc/board', f);
    expect(f).toHaveBeenCalledWith('/api/v1/overlays/_data?overlay=abc%2Fboard', {
      cache: 'no-store',
    });
  });

  it('asks only for what changed since a version, from the sample data when chosen', async () => {
    const f = stub(new Response(null, { status: 204 }));
    await expect(readOverlayData('sample', 7, null, f)).resolves.toEqual({ kind: 'unchanged' });
    expect(f).toHaveBeenCalledWith('/api/v1/overlays/_data?since=7&source=sample', {
      cache: 'no-store',
    });
  });

  it('says there is no live data without a session', async () => {
    const f = stub(
      new Response(JSON.stringify({ error: 'pipeline not started' }), { status: 503 }),
    );
    await expect(readOverlayData('live', null, null, f)).resolves.toEqual({ kind: 'no-live' });
  });

  it('fails on any other answer', async () => {
    const f = stub(new Response('nope', { status: 500 }));
    await expect(readOverlayData('live', null, null, f)).rejects.toThrow(
      '/api/v1/overlays/_data answered 500',
    );
  });
});

describe('listOverlayMetrics', () => {
  it("reads the overlay owner's metrics, leaving out malformed rows", async () => {
    const f = vi.fn().mockResolvedValue({
      metrics: [
        { name: 'Fuel', slug: 'fuel', shape: 'series', playerOnly: false },
        { name: 'No slug' },
      ],
    }) as unknown as <T>(path: string) => Promise<T>;
    expect(await listOverlayMetrics('abc/board', f)).toEqual([
      { name: 'Fuel', slug: 'fuel', series: true, playerOnly: false },
    ]);
    expect(f).toHaveBeenCalledWith('/api/v1/overlays/abc/board/metrics');
  });
});
