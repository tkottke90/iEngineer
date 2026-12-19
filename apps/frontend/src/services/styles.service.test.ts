import { describe, expect, it, vi } from 'vitest';
import {
  createStyle,
  deleteStyle,
  deleteStyleFile,
  duplicateStyle,
  getStyle,
  listStyles,
  renameStyleFile,
  saveStyleFile,
  setStyleViewers,
  updateStyle,
  uploadStyleFiles,
} from './styles.service';
import type { Requester } from './overlays.service';

const META = { id: 1, slug: 'hex', name: 'Hexagon', createdAt: 1, updatedAt: 2 };

/** A stub request that resolves `value`; a mock, typed as the generic requester it stands in for. */
function requester(value: unknown) {
  const fn = vi.fn().mockResolvedValue(value);
  return fn as typeof fn & Requester;
}

describe('style requests', () => {
  it("replaces a style's viewers", async () => {
    const send = requester(META);
    await setStyleViewers('hex', { userIds: [], groups: ['crew'] }, send);
    expect(send).toHaveBeenCalledWith('PUT', '/api/v1/styles/hex/viewers', {
      userIds: [],
      groups: ['crew'],
    });
  });

  it('lists the styles', async () => {
    const send = requester({ styles: [{ slug: 'hex' }] });
    await expect(listStyles(send)).resolves.toEqual([{ slug: 'hex' }]);
    expect(send).toHaveBeenCalledWith('GET', '/api/v1/styles');
  });

  it('creates a style with its slug and name', async () => {
    const send = requester(META);
    await expect(createStyle({ slug: 'hex', name: 'Hexagon' }, send)).resolves.toEqual(META);
    expect(send).toHaveBeenCalledWith('POST', '/api/v1/styles', { slug: 'hex', name: 'Hexagon' });
  });

  it('duplicates a style under a new slug and name', async () => {
    const send = requester(META);
    await duplicateStyle('hex', { newSlug: 'hex-copy', newName: 'Hexagon (copy)' }, send);
    expect(send).toHaveBeenCalledWith('POST', '/api/v1/styles/hex/duplicate', {
      newSlug: 'hex-copy',
      newName: 'Hexagon (copy)',
    });
  });

  it('deletes a style', async () => {
    const send = requester(undefined);
    await deleteStyle('hex', send);
    expect(send).toHaveBeenCalledWith('DELETE', '/api/v1/styles/hex');
  });

  it('reads a style for the editor', async () => {
    const send = requester({ meta: META, files: [], overlays: [] });
    await expect(getStyle('hex', send)).resolves.toEqual({ meta: META, files: [], overlays: [] });
    expect(send).toHaveBeenCalledWith('GET', '/api/v1/styles/hex');
  });

  it('patches a style with only what changed', async () => {
    const send = requester(META);
    await updateStyle('hex', { name: 'Hex' }, send);
    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/styles/hex', { name: 'Hex' });
  });

  it('encodes the slug', async () => {
    const send = requester(META);
    await getStyle('a b', send);
    expect(send).toHaveBeenCalledWith('GET', '/api/v1/styles/a%20b');
  });

  it('saves a file at its path, keeping the slashes', async () => {
    const send = requester({ path: 'fonts/x.css' });
    const save = { content: 'a{}', expectedEtag: 'e1' };
    await saveStyleFile('hex', 'fonts/x.css', save, send);
    expect(send).toHaveBeenCalledWith('PUT', '/api/v1/styles/hex/files/fonts/x.css', save);
  });

  it('renames a file', async () => {
    const send = requester([]);
    await renameStyleFile('hex', 'a.css', 'b.css', send);
    expect(send).toHaveBeenCalledWith('PATCH', '/api/v1/styles/hex/files/a.css', { to: 'b.css' });
  });

  it('deletes a file', async () => {
    const send = requester([]);
    await deleteStyleFile('hex', 'logo.svg', send);
    expect(send).toHaveBeenCalledWith('DELETE', '/api/v1/styles/hex/files/logo.svg');
  });

  it('uploads files in the file field, with an optional folder', async () => {
    const upload = vi.fn().mockResolvedValue({ saved: [] });
    const files = [new File(['x'], 'bg.png'), new File(['y'], 'font.woff2')];
    await uploadStyleFiles('hex', files, 'assets', upload as never);
    const [path, form] = upload.mock.calls[0] as [string, FormData];
    expect(path).toBe('/api/v1/styles/hex/files');
    expect((form.getAll('file') as File[]).map((f) => f.name)).toEqual(['bg.png', 'font.woff2']);
    expect(form.get('dir')).toBe('assets');
  });
});
