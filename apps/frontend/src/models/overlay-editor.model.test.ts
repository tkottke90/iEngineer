import type { EditorData, EditorFile, OverlayMeta } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import {
  OverlayEditor,
  settingsPatch,
  settingsProblem,
  draftOf,
  type EditorApi,
} from './overlay-editor.model';
import { MY_STYLE, OWNED, SHARED, mine } from '@/testing/ownership';

function file(
  path: string,
  content: string | null = `/* ${path} */`,
  etag = `e-${path}`,
): EditorFile {
  return {
    path,
    contentType: 'text/plain',
    size: content?.length ?? 10,
    etag,
    text: content !== null,
    content,
    updatedAt: 1,
  };
}

function meta(over: Partial<OverlayMeta> = {}): OverlayMeta {
  const m = {
    id: 1,
    slug: 'board',
    name: 'Board',
    width: 400,
    height: 900,
    pollMs: 1000,
    live: true,
    stylePath: null,
    createdAt: 1,
    updatedAt: 1,
    ...OWNED,
    ...over,
  };
  return { ...m, path: over.path ?? mine(m.slug) };
}

const DATA: EditorData = {
  meta: meta(),
  files: [
    file('index.njk', '<p>{{ race.lap }}</p>'),
    file('style.css', 'p {}'),
    file('logo.png', null),
  ],
  styles: [{ path: mine('hex'), name: 'Hexagon', ...MY_STYLE }],
};

function api(over: Partial<EditorApi> = {}): EditorApi {
  return {
    getOverlay: vi.fn().mockResolvedValue(DATA),
    saveFile: vi
      .fn()
      .mockImplementation(async (_slug: string, path: string, save: { content: string }) => ({
        ...file(path, save.content, `e2-${path}`),
      })),
    renameFile: vi.fn(),
    deleteFile: vi.fn(),
    uploadFiles: vi.fn().mockResolvedValue({ saved: [] }),
    getAgentChanges: vi.fn().mockResolvedValue([]),
    restoreFiles: vi.fn(),
    updateSettings: vi
      .fn()
      .mockImplementation(async (_slug: string, patch: Partial<OverlayMeta>) => meta(patch)),
    setOverlayViewers: vi
      .fn()
      .mockImplementation(async (_slug: string, viewers: { groups: string[] }) =>
        meta({ viewers: { users: [], groups: viewers.groups } }),
      ),
    ...over,
  };
}

async function loaded(over: Partial<EditorApi> = {}) {
  const stub = api(over);
  const editor = new OverlayEditor(mine('board'), stub);
  await editor.load();
  return { editor, stub };
}

const CHANGES = [
  { path: 'index.njk', created: false, at: '2026-12-01T00:00:00.000Z' },
  { path: 'style.css', created: true, at: '2026-12-01T00:00:00.000Z' },
];

describe('OverlayEditor', () => {
  describe('agent changes', () => {
    it('lists them on load and drops one the person saves', async () => {
      const { editor } = await loaded({ getAgentChanges: vi.fn().mockResolvedValue(CHANGES) });
      expect(editor.agentChanges.value).toEqual(CHANGES);

      editor.edit('index.njk', 'mine');
      await editor.save();

      expect(editor.agentChanges.value.map((c) => c.path)).toEqual(['style.css']);
    });

    it('takes the restored files and discards their unsaved drafts', async () => {
      const { editor, stub } = await loaded({
        getAgentChanges: vi.fn().mockResolvedValue(CHANGES),
        restoreFiles: vi.fn().mockResolvedValue({
          restored: ['index.njk', 'style.css'],
          files: [file('index.njk', 'before')],
          changes: [],
        }),
      });
      editor.edit('index.njk', 'unsaved');
      editor.open('style.css');

      expect(await editor.restore()).toEqual({ ok: true, value: ['index.njk', 'style.css'] });

      expect(stub.restoreFiles).toHaveBeenCalledWith(mine('board'), undefined);
      expect(editor.content('index.njk')).toBe('before');
      expect(editor.unsavedCount.value).toBe(0);
      expect(editor.active.value).toBe('index.njk');
      expect(editor.agentChanges.value).toEqual([]);
    });

    it('still opens when the list cannot be read', async () => {
      const { editor } = await loaded({
        getAgentChanges: vi.fn().mockRejectedValue(new Error('down')),
      });
      expect(editor.status.value).toBe('ready');
      expect(editor.agentChanges.value).toEqual([]);
    });
  });

  describe('load', () => {
    it('holds the settings, files and styles, with the entry open', async () => {
      const { editor } = await loaded();
      expect(editor.status.value).toBe('ready');
      expect(editor.meta.value?.name).toBe('Board');
      expect(editor.files.value.map((f) => f.path)).toEqual(['index.njk', 'style.css', 'logo.png']);
      expect(editor.active.value).toBe('index.njk');
      expect(editor.unsavedCount.value).toBe(0);
    });

    it('says the overlay is missing on a 404', async () => {
      const { editor } = await loaded({
        getOverlay: vi.fn().mockRejectedValue(new ApiError(404, 'x', 'not_found')),
      });
      expect(editor.status.value).toBe('missing');
    });

    it('says why when the server cannot be reached', async () => {
      const { editor } = await loaded({
        getOverlay: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
      });
      expect(editor.status.value).toBe('error');
      expect(editor.error.value).toBe("Couldn't reach the server");
    });
  });

  describe('ownership', () => {
    it('is editable for the owner', async () => {
      const { editor } = await loaded();
      expect(editor.readOnly.value).toBe(false);
    });

    it('is read-only for a viewer', async () => {
      const { editor } = await loaded({
        getOverlay: vi.fn().mockResolvedValue({ ...DATA, meta: meta(SHARED) }),
      });
      expect(editor.readOnly.value).toBe(true);
    });

    it('shares through the API and takes the answer as its meta', async () => {
      const { editor, stub } = await loaded();
      const outcome = await editor.share({ userIds: [2], groups: ['crew'] });
      expect(stub.setOverlayViewers).toHaveBeenCalledWith(mine('board'), {
        userIds: [2],
        groups: ['crew'],
      });
      expect(outcome.ok).toBe(true);
      expect(editor.meta.value?.viewers?.groups).toEqual(['crew']);
    });

    it('keeps the meta and says why when sharing fails', async () => {
      const { editor } = await loaded({
        setOverlayViewers: vi
          .fn()
          .mockRejectedValue(new ApiError(400, 'x', 'invalid', 'You are not in group "pit"')),
      });
      const outcome = await editor.share({ userIds: [], groups: ['pit'] });
      expect(outcome).toEqual({ ok: false, message: 'You are not in group "pit"' });
      expect(editor.meta.value?.viewers?.groups).toEqual([]);
    });

    it('does not count sharing as an unsaved change', async () => {
      const { editor } = await loaded();
      await editor.share({ userIds: [2], groups: [] });
      expect(editor.unsavedCount.value).toBe(0);
    });
  });

  describe('unsaved changes', () => {
    it('counts a file whose draft differs from what was saved', async () => {
      const { editor } = await loaded();
      editor.edit('style.css', 'p { color: red }');
      expect(editor.unsavedFiles.value).toEqual(['style.css']);
      expect(editor.unsavedCount.value).toBe(1);
      expect(editor.content('style.css')).toBe('p { color: red }');
    });

    it('does not count a draft edited back to what was saved', async () => {
      const { editor } = await loaded();
      editor.edit('style.css', 'x');
      editor.edit('style.css', 'p {}');
      expect(editor.unsavedCount.value).toBe(0);
    });

    it('counts changed settings once, however many fields changed', async () => {
      const { editor } = await loaded();
      editor.setSetting('name', 'Board 2');
      editor.setSetting('width', '');
      editor.edit('style.css', 'x');
      expect(editor.settingsChanged.value).toBe(true);
      expect(editor.unsavedCount.value).toBe(2);
    });

    it('gives the unsaved text for a preview', async () => {
      const { editor } = await loaded();
      editor.edit('style.css', 'x');
      editor.newFile('head.njk');
      expect(editor.buffers()).toEqual({ 'style.css': 'x', 'head.njk': '' });
    });
  });

  describe('new files', () => {
    it('adds an unsaved file with its starter content and opens it', async () => {
      const { editor } = await loaded();
      expect(editor.newFile('script.js')).toEqual({ ok: true, value: undefined });
      expect(editor.active.value).toBe('script.js');
      expect(editor.content('script.js')).toContain('iengineer:update');
      expect(editor.unsavedFiles.value).toEqual(['script.js']);
    });

    it('refuses a path that exists, or that the server would refuse', async () => {
      const { editor } = await loaded();
      expect(editor.newFile('style.css')).toEqual({
        ok: false,
        message: 'A file with that path already exists',
      });
      expect(editor.newFile('logo2.png').ok).toBe(false);
      expect(editor.newFile('_x.css').ok).toBe(false);
    });
  });

  describe('save', () => {
    it('saves each unsaved file with the etag it started from, then clears it', async () => {
      const { editor, stub } = await loaded();
      editor.edit('style.css', 'x');
      const result = await editor.save();
      expect(stub.saveFile).toHaveBeenCalledWith(mine('board'), 'style.css', {
        content: 'x',
        expectedEtag: 'e-style.css',
      });
      expect(result).toEqual({ conflicts: [], errors: [], newPath: null });
      expect(editor.unsavedCount.value).toBe(0);
      expect(editor.file('style.css')?.etag).toBe('e2-style.css');
    });

    it('saves a new file with no etag', async () => {
      const { editor, stub } = await loaded();
      editor.newFile('head.njk');
      await editor.save();
      expect(stub.saveFile).toHaveBeenCalledWith(mine('board'), 'head.njk', {
        content: '',
        expectedEtag: null,
      });
      expect(editor.unsavedCount.value).toBe(0);
    });

    it('sets a conflict aside and saves the other files', async () => {
      const saveFile = vi
        .fn()
        .mockImplementation(async (_s: string, path: string, save: { content: string }) => {
          if (path === 'style.css') throw new ApiError(409, 'x', 'conflict', 'changed');
          return file(path, save.content, 'e2');
        });
      const { editor } = await loaded({ saveFile });
      editor.edit('style.css', 'x');
      editor.edit('index.njk', 'y');
      const result = await editor.save();
      expect(result.conflicts).toEqual(['style.css']);
      expect(editor.unsavedFiles.value).toEqual(['style.css']);
    });

    it('notes any other failure and carries on', async () => {
      const saveFile = vi
        .fn()
        .mockImplementation(async (_s: string, path: string, save: { content: string }) => {
          if (path === 'index.njk') throw new ApiError(400, 'x', 'limit', 'The file is too large');
          return file(path, save.content, 'e2');
        });
      const { editor } = await loaded({ saveFile });
      editor.edit('index.njk', 'y');
      editor.edit('style.css', 'x');
      const result = await editor.save();
      expect(result.errors).toEqual([{ path: 'index.njk', message: 'The file is too large' }]);
      expect(editor.unsavedFiles.value).toEqual(['index.njk']);
    });

    it('overwrites conflicting files with force', async () => {
      const { editor, stub } = await loaded();
      editor.edit('style.css', 'x');
      await editor.overwrite(['style.css']);
      expect(stub.saveFile).toHaveBeenCalledWith(mine('board'), 'style.css', {
        content: 'x',
        expectedEtag: 'e-style.css',
        force: true,
      });
      expect(editor.unsavedCount.value).toBe(0);
    });

    it('saves only the changed settings, after the files', async () => {
      const order: string[] = [];
      const { editor, stub } = await loaded({
        saveFile: vi.fn().mockImplementation(async (_s: string, path: string) => {
          order.push(`file ${path}`);
          return file(path, 'x', 'e2');
        }),
        updateSettings: vi
          .fn()
          .mockImplementation(async (_s: string, patch: Partial<OverlayMeta>) => {
            order.push('settings');
            return meta(patch);
          }),
      });
      editor.edit('style.css', 'x');
      editor.setSetting('live', false);
      editor.setSetting('width', '');
      await editor.save();
      expect(order).toEqual(['file style.css', 'settings']);
      expect(stub.updateSettings).toHaveBeenCalledWith(mine('board'), { width: null, live: false });
      expect(editor.settingsChanged.value).toBe(false);
    });

    it('reports a new slug and saves later files under it', async () => {
      const { editor, stub } = await loaded();
      editor.setSetting('slug', 'tower');
      const result = await editor.save();
      expect(result.newPath).toBe(mine('tower'));
      expect(editor.path).toBe(mine('tower'));
      editor.edit('style.css', 'x');
      await editor.save();
      expect(stub.saveFile).toHaveBeenLastCalledWith(mine('tower'), 'style.css', expect.anything());
    });

    it('saves nothing while a setting is not valid', async () => {
      const { editor, stub } = await loaded();
      editor.edit('style.css', 'x');
      editor.setSetting('pollMs', '100');
      const result = await editor.save();
      expect(result.errors).toEqual([
        { path: null, message: 'Poll interval: a whole number of ms, at least 250' },
      ]);
      expect(stub.saveFile).not.toHaveBeenCalled();
    });
  });

  describe('rename, delete, upload', () => {
    it('renames a file on the server, moving its draft and keeping it open', async () => {
      const renameFile = vi
        .fn()
        .mockResolvedValue([file('index.njk'), file('main.css', 'p {}'), file('logo.png', null)]);
      const { editor } = await loaded({ renameFile });
      editor.open('style.css');
      editor.edit('style.css', 'x');
      expect(await editor.rename('style.css', 'main.css')).toEqual({ ok: true, value: undefined });
      expect(renameFile).toHaveBeenCalledWith(mine('board'), 'style.css', 'main.css');
      expect(editor.active.value).toBe('main.css');
      expect(editor.content('main.css')).toBe('x');
    });

    it('renames a new file only here', async () => {
      const { editor, stub } = await loaded();
      editor.newFile('a.njk');
      await editor.rename('a.njk', 'b.njk');
      expect(stub.renameFile).not.toHaveBeenCalled();
      expect(editor.unsavedFiles.value).toEqual(['b.njk']);
    });

    it('deletes a file with its draft and opens the entry', async () => {
      const deleteFile = vi.fn().mockResolvedValue([file('index.njk'), file('logo.png', null)]);
      const { editor } = await loaded({ deleteFile });
      editor.open('style.css');
      editor.edit('style.css', 'x');
      await editor.remove('style.css');
      expect(editor.files.value.map((f) => f.path)).toEqual(['index.njk', 'logo.png']);
      expect(editor.active.value).toBe('index.njk');
      expect(editor.unsavedCount.value).toBe(0);
    });

    it('says why a delete failed and keeps the file', async () => {
      const deleteFile = vi
        .fn()
        .mockRejectedValue(new ApiError(400, 'x', 'invalid', 'index.njk is the entry template'));
      const { editor } = await loaded({ deleteFile });
      expect(await editor.remove('index.njk')).toEqual({
        ok: false,
        message: 'index.njk is the entry template',
      });
      expect(editor.files.value).toHaveLength(3);
    });

    it('uploads files, reads them back, and drops the drafts they replaced', async () => {
      const after: EditorData = {
        ...DATA,
        files: [file('index.njk'), file('style.css', 'uploaded'), file('logo.png', null)],
      };
      const getOverlay = vi.fn().mockResolvedValueOnce(DATA).mockResolvedValue(after);
      const { editor, stub } = await loaded({ getOverlay });
      editor.edit('style.css', 'x');
      const css = new File(['uploaded'], 'style.css');
      await editor.upload([css]);
      expect(stub.uploadFiles).toHaveBeenCalledWith(mine('board'), [css]);
      expect(editor.content('style.css')).toBe('uploaded');
      expect(editor.unsavedCount.value).toBe(0);
    });
  });
});

describe('settings helpers', () => {
  it('turns saved settings into a form draft', () => {
    expect(draftOf(meta({ width: null }))).toEqual({
      name: 'Board',
      slug: 'board',
      width: '',
      height: '900',
      pollMs: '1000',
      live: true,
      stylePath: null,
    });
  });

  it('patches only what changed', () => {
    expect(
      settingsPatch(meta(), { ...draftOf(meta()), height: '', stylePath: mine('hex') }),
    ).toEqual({ height: null, stylePath: mine('hex') });
    expect(settingsPatch(meta(), draftOf(meta()))).toEqual({});
  });

  it.each([
    [{ name: ' ' }, 'Give the overlay a name'],
    [{ slug: 'Bad Slug' }, 'Slug: lowercase letters, digits and -, not starting with -'],
    [{ width: '8000' }, 'Width: a whole number from 1 to 7680'],
    [{ height: '1.5' }, 'Height: a whole number from 1 to 4320'],
    [{ pollMs: 'fast' }, 'Poll interval: a whole number of ms, at least 250'],
  ])('refuses %j', (change, problem) => {
    expect(settingsProblem({ ...draftOf(meta()), ...change })).toBe(problem);
  });

  it('takes valid settings, any size included', () => {
    expect(settingsProblem({ ...draftOf(meta()), width: '', height: '' })).toBeNull();
  });
});
