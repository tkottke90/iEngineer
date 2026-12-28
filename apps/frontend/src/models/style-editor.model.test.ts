import type { EditorFile, StyleEditorData, StyleMeta } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { StyleEditor, styleProblem, stylePatch, type StyleEditorApi } from './style-editor.model';
import { OWNED, mine } from '@/testing/ownership';

function file(
  path: string,
  content: string | null = `/* ${path} */`,
  etag = `e-${path}`,
): EditorFile {
  return {
    path,
    contentType: content === null ? 'image/png' : 'text/css',
    size: 10,
    etag,
    text: content !== null,
    content,
    updatedAt: 1,
  };
}

function meta(over: Partial<StyleMeta> = {}): StyleMeta {
  const m = { id: 1, slug: 'hex', name: 'Hexagon', createdAt: 1, updatedAt: 1, ...OWNED, ...over };
  return { ...m, path: over.path ?? mine(m.slug) };
}

const DATA: StyleEditorData = {
  meta: meta(),
  files: [file('style.css', 'body {}'), file('bg.png', null)],
  overlays: [
    { path: mine('board'), name: 'Standings tower', width: 400, height: 900, attached: true },
    { path: mine('lower'), name: 'Lower third', width: null, height: null, attached: false },
  ],
};

function api(over: Partial<StyleEditorApi> = {}): StyleEditorApi {
  return {
    getStyle: vi.fn().mockResolvedValue(DATA),
    saveStyleFile: vi
      .fn()
      .mockImplementation(async (_slug: string, path: string, save: { content: string }) =>
        file(path, save.content, `e2-${path}`),
      ),
    renameStyleFile: vi.fn(),
    deleteStyleFile: vi.fn(),
    uploadStyleFiles: vi.fn().mockResolvedValue({ saved: [] }),
    getStyleAgentChanges: vi.fn().mockResolvedValue([]),
    restoreStyleFiles: vi.fn(),
    updateStyle: vi
      .fn()
      .mockImplementation(async (_slug: string, patch: Partial<StyleMeta>) => meta(patch)),
    setStyleViewers: vi.fn().mockImplementation(async () => meta()),
    ...over,
  };
}

async function loaded(over: Partial<StyleEditorApi> = {}) {
  const stub = api(over);
  const editor = new StyleEditor(mine('hex'), stub);
  await editor.load();
  return { editor, stub };
}

describe('StyleEditor', () => {
  it('opens style.css, its entry', async () => {
    const { editor } = await loaded();
    expect(editor.entry).toBe('style.css');
    expect(editor.active.value).toBe('style.css');
  });

  it('knows the overlays that use the style', async () => {
    const { editor } = await loaded();
    expect(editor.usedBy.value).toEqual([{ path: mine('board'), name: 'Standings tower' }]);
  });

  it('serves its files from the style URL', async () => {
    const { editor } = await loaded();
    expect(editor.fileUrl('bg.png')).toBe(`/api/v1/styles/${mine('hex')}/raw/bg.png`);
  });

  it('says a missing style is missing', async () => {
    const stub = api({ getStyle: vi.fn().mockRejectedValue(new ApiError(404, 'x')) });
    const editor = new StyleEditor(mine('gone'), stub);
    await editor.load();
    expect(editor.status.value).toBe('missing');
    expect(editor.error.value).toBe('That style no longer exists');
  });

  it('adds a new CSS or SVG file, empty', async () => {
    const { editor } = await loaded();
    expect(editor.newFile('logo.svg')).toEqual({ ok: true, value: undefined });
    expect(editor.content('logo.svg')).toBe('');
    expect(editor.active.value).toBe('logo.svg');
  });

  it('refuses a new template or script, listing the style types', async () => {
    const { editor } = await loaded();
    expect(editor.newFile('row.njk')).toEqual({
      ok: false,
      message: 'The file type must be one of .css, .svg',
    });
    expect(editor.newFile('app.js')).toEqual({
      ok: false,
      message: 'The file type must be one of .css, .svg',
    });
  });

  it('saves an edited file through the style API', async () => {
    const { editor, stub } = await loaded();
    editor.edit('style.css', 'body { color: red }');
    await editor.save();
    expect(stub.saveStyleFile).toHaveBeenCalledWith(mine('hex'), 'style.css', {
      content: 'body { color: red }',
      expectedEtag: 'e-style.css',
    });
    expect(editor.unsavedCount.value).toBe(0);
  });

  it('saves only a changed name', async () => {
    const { editor, stub } = await loaded();
    editor.setSetting('name', 'Hex ');
    const result = await editor.save();
    expect(stub.updateStyle).toHaveBeenCalledWith(mine('hex'), { name: 'Hex' });
    expect(result.newPath).toBeNull();
  });

  it('answers the new slug when Save changed it', async () => {
    const { editor } = await loaded();
    editor.setSetting('slug', 'hexagon');
    const result = await editor.save();
    expect(result.newPath).toBe(mine('hexagon'));
    expect(editor.path).toBe(mine('hexagon'));
  });

  it('shares through the style API', async () => {
    const { editor, stub } = await loaded();
    await editor.share({ userIds: [], groups: ['crew'] });
    expect(stub.setStyleViewers).toHaveBeenCalledWith(mine('hex'), {
      userIds: [],
      groups: ['crew'],
    });
  });

  it('saves nothing with an invalid slug', async () => {
    const { editor, stub } = await loaded();
    editor.setSetting('slug', '-bad');
    const result = await editor.save();
    expect(result.errors).toEqual([
      { path: null, message: 'Slug: lowercase letters, digits and -, not starting with -' },
    ]);
    expect(stub.updateStyle).not.toHaveBeenCalled();
  });
});

describe('style settings helpers', () => {
  it('patches only what changed', () => {
    expect(stylePatch(meta(), { name: 'Hexagon', slug: 'hex' })).toEqual({});
    expect(stylePatch(meta(), { name: 'Hex', slug: 'hex-2' })).toEqual({
      name: 'Hex',
      slug: 'hex-2',
    });
  });

  it('asks for a name', () => {
    expect(styleProblem({ name: ' ', slug: 'hex' })).toBe('Give the style a name');
    expect(styleProblem({ name: 'Hex', slug: 'hex' })).toBeNull();
  });
});
