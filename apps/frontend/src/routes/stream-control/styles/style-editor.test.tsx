import type { EditorFile, StyleEditorData, StyleMeta } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorHandle } from '@/components/code-editor/code-editor';
import { ApiError } from '@/services/api';
import * as service from '@/services/styles.service';
import { StyleEditorPage } from './style-editor';
import { OWNED, SHARED, mine } from '@/testing/ownership';

vi.mock('@/services/styles.service', () => ({
  listStyles: vi.fn(),
  createStyle: vi.fn(),
  duplicateStyle: vi.fn(),
  deleteStyle: vi.fn(),
  getStyle: vi.fn(),
  updateStyle: vi.fn(),
  saveStyleFile: vi.fn(),
  renameStyleFile: vi.fn(),
  deleteStyleFile: vi.fn(),
  uploadStyleFiles: vi.fn(),
  getStyleAgentChanges: vi.fn(async () => []),
  restoreStyleFiles: vi.fn(),
  setStyleViewers: vi.fn(),
  styleFileUrl: (path: string, file: string) => `/api/v1/styles/${path}/raw/${file}`,
}));
const nav = vi.hoisted(() => ({
  route: vi.fn(),
  params: { owner: '0000000000000001', slug: 'hex' } as Record<string, string>,
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({
    route: nav.route,
    path: '/stream-control/styles/0000000000000001/hex',
    query: {},
  }),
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
// CodeMirror does not run in jsdom: a textarea stands in.
vi.mock('@/components/code-editor/code-editor', () => ({
  CodeEditor: ({
    path,
    doc,
    onChange,
    onReady,
    readOnly,
  }: {
    path: string;
    doc: string;
    onChange: (p: string, d: string) => void;
    onReady?: (h: EditorHandle | null) => void;
    readOnly?: boolean;
  }) => {
    useEffect(() => {
      onReady?.({
        jump: vi.fn(),
        insert: vi.fn(),
        insertTemplate: vi.fn(),
        forget: vi.fn(),
        format: vi.fn(),
      });
    }, [onReady]);
    return (
      <textarea
        aria-label="Code"
        data-path={path}
        value={doc}
        readOnly={readOnly}
        onInput={(e) => onChange(path, e.currentTarget.value)}
      />
    );
  },
}));

const api = vi.mocked(service);

function file(path: string, content: string | null = `/* ${path} */`): EditorFile {
  return {
    path,
    contentType: content === null ? 'image/png' : 'text/css',
    size: 2048,
    etag: `e-${path}`,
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
  files: [
    file('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    file('style.css', 'body {}'),
    file('bg.png', null),
  ],
  overlays: [
    { path: mine('board'), name: 'Standings tower', width: 400, height: 900, attached: true },
    { path: mine('lower'), name: 'Lower third', width: null, height: null, attached: false },
  ],
};

describe('StyleEditorPage', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    vi.resetAllMocks();
    nav.params = { owner: '0000000000000001', slug: 'hex' };
    api.getStyle.mockResolvedValue(DATA);
    api.saveStyleFile.mockImplementation(async (_slug, path, save) => ({
      ...file(path, save.content),
      etag: 'e2',
    }));
    api.updateStyle.mockImplementation(async (_slug, patch) => meta(patch as Partial<StyleMeta>));
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const mount = async () => {
    await act(async () => render(<StyleEditorPage />, host));
    await settle();
  };
  const press = async (el: HTMLElement | null | undefined) => {
    await act(async () => el!.click());
    await settle();
  };
  const button = (scope: ParentNode, text: string) =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
      | HTMLButtonElement
      | undefined;
  const rows = () =>
    [...host.querySelectorAll('ul[aria-label="Style files"] li')] as HTMLLIElement[];
  const fileRow = (path: string) =>
    rows().find((li) => li.querySelector('button')?.textContent?.startsWith(path))!;
  const open = (path: string) => press(fileRow(path).querySelector('button'));
  const code = () => host.querySelector('textarea[aria-label="Code"]') as HTMLTextAreaElement;
  const dialog = () => host.querySelector('dialog[open]') as HTMLDialogElement | null;
  const header = () => host.querySelector('header')!;
  const view = () => host.querySelector('[aria-label="View"]')!;
  const preview = () => host.querySelector('img[alt^="Preview of"]') as HTMLImageElement | null;
  const saveStatus = () =>
    host.querySelector('section[aria-label="Editor"] [aria-live]')?.textContent;
  const setting = (name: string) =>
    host.querySelector(`section[aria-label="Settings"] [name="${name}"]`) as HTMLInputElement;
  const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('offers to restore what an agent changed, and does so after asking', async () => {
    api.getStyleAgentChanges.mockResolvedValue([
      { path: 'style.css', created: false, at: '2026-12-01T00:00:00.000Z' },
    ]);
    api.restoreStyleFiles.mockResolvedValue({
      restored: ['style.css'],
      files: [file('style.css', 'body { color: red }')],
      changes: [],
    });
    await mount();
    const panel = () => host.querySelector('section[aria-label="Agent changes"]');

    await press(panel()?.querySelector<HTMLButtonElement>('[aria-label="Restore style.css"]'));
    expect(api.restoreStyleFiles).not.toHaveBeenCalled();
    await press(button(dialog()!, 'Restore'));

    expect(api.restoreStyleFiles).toHaveBeenCalledWith(mine('hex'), 'style.css');
    expect(code().value).toBe('body { color: red }');
    expect(panel()).toBeNull();
  });

  describe('loading', () => {
    it('shows the style name as the back link to the list', async () => {
      await mount();
      const links = [...header().querySelectorAll('a[href="/stream-control/styles"]')].map(
        (a) => a.textContent,
      );
      expect(links).toEqual(['Styles', '‹ Hexagon']);
    });

    it('lists style.css first, open, without rename or delete', async () => {
      await mount();
      expect(rows().map((li) => li.querySelector('button')?.textContent?.split(/\d/)[0])).toEqual([
        'style.css',
        'bg.png',
        'logo.svg',
      ]);
      expect(code().dataset.path).toBe('style.css');
      expect(fileRow('style.css').querySelector('button[aria-label^="Actions"]')).toBeNull();
      expect(
        fileRow('logo.svg').querySelector('button[aria-label="Actions for logo.svg"]'),
      ).not.toBeNull();
    });

    it('takes only the style file types in the upload picker', async () => {
      await mount();
      expect(host.querySelector('input[type="file"]')?.getAttribute('accept')).toBe(
        '.css,.svg,.png,.jpg,.jpeg,.gif,.webp,.woff2',
      );
    });

    it('says when there is no style with that slug', async () => {
      api.getStyle.mockRejectedValue(new ApiError(404, 'x'));
      await mount();
      expect(host.textContent).toContain('No style with that slug.');
      expect(host.querySelector('main a[href="/stream-control/styles"]')?.textContent).toBe(
        'Back to the styles',
      );
    });

    it('says why the style could not be read, and retries', async () => {
      api.getStyle.mockRejectedValueOnce(new TypeError('offline'));
      await mount();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "Couldn't reach the server",
      );
      await press(button(host, 'Retry'));
      expect(code()).not.toBeNull();
    });
  });

  describe('settings', () => {
    it("shows the style's name and slug, and the overlays using it", async () => {
      await mount();
      expect(setting('name').value).toBe('Hexagon');
      expect(setting('slug').value).toBe('hex');
      const used = [...host.querySelectorAll('section[aria-label="Settings"] a')].map((a) => [
        a.textContent,
        a.getAttribute('href'),
      ]);
      expect(used).toEqual([['Standings tower', `/stream-control/overlays/${mine('board')}`]]);
    });

    it('saves a new slug and moves to its address', async () => {
      await mount();
      await type(setting('slug'), 'hexagon');
      expect(saveStatus()).toBe('1 unsaved change');
      await press(button(header(), 'Save'));
      expect(api.updateStyle).toHaveBeenCalledWith(mine('hex'), { slug: 'hexagon' });
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/styles/${mine('hexagon')}`, true);
    });

    it('says why the settings cannot be saved', async () => {
      await mount();
      await type(setting('name'), '');
      expect(host.querySelector('section[aria-label="Settings"] [role="alert"]')?.textContent).toBe(
        'Give the style a name',
      );
    });
  });

  describe('editing', () => {
    it('counts an edit and saves it', async () => {
      await mount();
      await type(code(), 'body { color: red }');
      expect(saveStatus()).toBe('1 unsaved change');
      await press(button(header(), 'Save'));
      expect(api.saveStyleFile).toHaveBeenCalledWith(mine('hex'), 'style.css', {
        content: 'body { color: red }',
        expectedEtag: 'e-style.css',
      });
      expect(saveStatus()).toBe('Saved');
    });

    it('asks before leaving with unsaved changes', async () => {
      await mount();
      await type(code(), 'x');
      await press(header().querySelector('a[href="/stream-control/styles"]') as HTMLAnchorElement);
      expect(dialog()?.textContent).toContain('Leave without saving 1 change?');
    });

    it('refuses a new file of a type styles do not take', async () => {
      await mount();
      await press(host.querySelector('button[aria-label="New file"]') as HTMLButtonElement);
      await type(dialog()!.querySelector('input[name="path"]') as HTMLInputElement, 'row.njk');
      await act(async () => dialog()!.querySelector('form')!.requestSubmit());
      await settle();
      expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
        'The file type must be one of .css, .svg',
      );
    });

    it('shows an image from the style URL', async () => {
      await mount();
      await open('bg.png');
      expect(host.querySelector('img[alt="bg.png"]')?.getAttribute('src')).toBe(
        `/api/v1/styles/${mine('hex')}/raw/bg.png`,
      );
    });
  });

  describe('preview', () => {
    it('is off for CSS, saying what it shows', async () => {
      await mount();
      const previewButton = button(view(), 'Preview')!;
      expect(previewButton.disabled).toBe(true);
      expect(previewButton.title).toBe('Preview shows images and SVG files');
    });

    it('shows an SVG as edited, before Save', async () => {
      await mount();
      await open('logo.svg');
      await type(code(), '<svg><circle r="4"/></svg>');
      await press(button(view(), 'Preview'));
      expect(decodeURIComponent(preview()!.src)).toBe(
        'data:image/svg+xml;charset=utf-8,<svg><circle r="4"/></svg>',
      );
    });

    it('shows an image from its saved file', async () => {
      await mount();
      await open('bg.png');
      await press(button(view(), 'Preview'));
      expect(preview()?.getAttribute('src')).toBe(`/api/v1/styles/${mine('hex')}/raw/bg.png`);
    });

    it('returns to the editor when a CSS file is opened', async () => {
      await mount();
      await open('logo.svg');
      await press(button(view(), 'Preview'));
      await open('style.css');
      expect(preview()).toBeNull();
      expect(button(view(), 'Editor')?.getAttribute('aria-pressed')).toBe('true');
    });
  });

  describe('ownership', () => {
    it('opens a shared style read-only, saying who shares it', async () => {
      api.getStyle.mockResolvedValue({ ...DATA, meta: meta(SHARED) });
      await mount();
      expect(host.querySelector('section[aria-label="Shared with you"]')?.textContent).toContain(
        'Shared by Ana.',
      );
      expect([button(header(), 'Save'), button(header(), 'Share')]).toEqual([undefined, undefined]);
      expect(code().readOnly).toBe(true);
      expect(host.querySelector('button[aria-label="New file"]')).toBeNull();
      expect(
        host.querySelector('section[aria-label="Settings"] fieldset')?.hasAttribute('disabled'),
      ).toBe(true);
    });

    it("makes a viewer's copy and opens it", async () => {
      api.getStyle.mockResolvedValue({ ...DATA, meta: meta(SHARED) });
      api.duplicateStyle.mockResolvedValue(meta({ slug: 'hex-copy' }));
      await mount();
      await press(
        button(host.querySelector('section[aria-label="Shared with you"]')!, 'Make a copy'),
      );
      await act(async () => dialog()!.querySelector('form')!.requestSubmit());
      await settle();
      expect(api.duplicateStyle).toHaveBeenCalledWith(mine('hex'), {
        newSlug: 'hex-copy',
        newName: 'Hexagon (copy)',
      });
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/styles/${mine('hex-copy')}`);
    });

    it('gives the owner Share beside Save', async () => {
      await mount();
      await press(button(header(), 'Share'));
      expect(dialog()?.getAttribute('aria-label')).toBe('Share Hexagon');
    });
  });
});
