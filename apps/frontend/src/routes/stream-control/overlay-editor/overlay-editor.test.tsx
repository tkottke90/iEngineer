import type { EditorData, EditorFile, OverlayMeta } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorHandle } from '@/components/code-editor/code-editor';
import { ApiError } from '@/services/api';
import * as service from '@/services/overlays.service';
import * as styleService from '@/services/styles.service';
import { OverlayEditorPage } from './overlay-editor';
import { MY_STYLE, OWNED, SHARED, THEM, mine, theirs } from '@/testing/ownership';

vi.mock('@/services/overlays.service', () => ({
  listOverlays: vi.fn(),
  createOverlay: vi.fn(),
  duplicateOverlay: vi.fn(),
  deleteOverlay: vi.fn(),
  setOverlayLive: vi.fn(),
  getOverlay: vi.fn(),
  saveFile: vi.fn(),
  renameFile: vi.fn(),
  deleteFile: vi.fn(),
  uploadFiles: vi.fn(),
  getAgentChanges: vi.fn(async () => []),
  restoreFiles: vi.fn(),
  updateSettings: vi.fn(),
  previewOverlay: vi.fn(),
  readOverlayData: vi.fn(),
  listOverlayMetrics: vi.fn().mockResolvedValue([]),
  setOverlayViewers: vi.fn(),
  getOverlayUrl: vi.fn(),
  resetOverlayUrl: vi.fn(),
  overlayFileUrl: (path: string, file: string) => `/api/v1/overlays/${path}/raw/${file}`,
}));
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
  params: { owner: '0000000000000001', slug: 'board' } as Record<string, string>,
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({
    route: nav.route,
    path: '/stream-control/overlays/0000000000000001/board',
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
// CodeMirror does not run in jsdom: a textarea stands in, with a handle of spies.
const cm = vi.hoisted(() => ({
  handle: null as unknown as {
    jump: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    insertTemplate: ReturnType<typeof vi.fn>;
    forget: ReturnType<typeof vi.fn>;
    format: ReturnType<typeof vi.fn>;
  },
}));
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
      onReady?.(cm.handle as unknown as EditorHandle);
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
const styleApi = vi.mocked(styleService);

function file(path: string, content: string | null = `/* ${path} */`): EditorFile {
  return {
    path,
    contentType: content === null ? 'image/png' : 'text/plain',
    size: 1536,
    etag: `e-${path}`,
    text: content !== null,
    content,
    updatedAt: 1,
  };
}

function meta(over: Partial<OverlayMeta> = {}): OverlayMeta {
  const m = {
    id: 1,
    slug: 'board',
    name: 'Standings tower',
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
    file('style.css', 'p {}'),
    file('index.njk', '<p>{{ race.lap }}</p>'),
    file('logo.png', null),
  ],
  styles: [{ path: mine('hex'), name: 'Hexagon', ...MY_STYLE }],
};

describe('OverlayEditorPage', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    vi.resetAllMocks();
    nav.params = { owner: '0000000000000001', slug: 'board' };
    cm.handle = {
      jump: vi.fn(),
      insert: vi.fn(),
      insertTemplate: vi.fn(),
      forget: vi.fn(),
      format: vi.fn(),
    };
    api.getOverlay.mockResolvedValue(DATA);
    api.saveFile.mockImplementation(async (_slug, path, save) => ({
      ...file(path, save.content),
      etag: 'e2',
    }));
    api.updateSettings.mockImplementation(async (_slug, patch) =>
      meta(patch as Partial<OverlayMeta>),
    );
    api.readOverlayData.mockResolvedValue({ kind: 'unchanged' });
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    vi.useRealTimers();
    localStorage.clear();
  });

  // Two macrotasks: an effect that starts a request on a timer, then the request's own promises.
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const mount = async () => {
    await act(async () => render(<OverlayEditorPage />, host));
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
  const fileRow = (path: string) =>
    [...host.querySelectorAll('ul[aria-label="Overlay files"] li')].find((li) =>
      li.querySelector('button')?.textContent?.startsWith(path),
    ) as HTMLLIElement;
  const code = () => host.querySelector('textarea[aria-label="Code"]') as HTMLTextAreaElement;
  const dialog = () => host.querySelector('dialog[open]') as HTMLDialogElement | null;
  const header = () => host.querySelector('header')!;
  const saveStatus = () =>
    host.querySelector('section[aria-label="Editor"] [aria-live]')?.textContent;
  const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const setting = (name: string) =>
    host.querySelector(`section[aria-label="Settings"] [name="${name}"]`) as HTMLInputElement;

  describe('loading', () => {
    it('names the overlay in the sub-header with a link back', async () => {
      await mount();
      const back = [...header().querySelectorAll('a[href="/stream-control/overlays"]')].map(
        (a) => a.textContent,
      );
      expect(back).toContain('‹ Standings tower');
    });

    it('lists the entry first, then the files by path, with their sizes', async () => {
      await mount();
      const rows = [
        ...host.querySelectorAll('ul[aria-label="Overlay files"] li > div > button:first-child'),
      ].map((b) => b.textContent);
      expect(rows).toEqual(['index.njk1.5 KB', 'logo.png1.5 KB', 'style.css1.5 KB']);
    });

    it('opens the entry in the editor, with nothing unsaved', async () => {
      await mount();
      expect(code().dataset.path).toBe('index.njk');
      expect(code().value).toBe('<p>{{ race.lap }}</p>');
      expect(button(header(), 'Save')?.disabled).toBe(true);
    });

    it('says when there is no such overlay', async () => {
      api.getOverlay.mockRejectedValue(new ApiError(404, 'x', 'not_found'));
      await mount();
      expect(host.textContent).toContain('No overlay called board.');
    });

    it('says why the overlay could not be read, and retries', async () => {
      api.getOverlay.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await mount();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "Couldn't reach the server",
      );
      await press(button(host, 'Retry'));
      expect(code()).not.toBeNull();
    });
  });

  describe('editing', () => {
    it('opens a file from the list', async () => {
      await mount();
      await press(fileRow('style.css').querySelector('button'));
      expect(code().dataset.path).toBe('style.css');
      expect(code().value).toBe('p {}');
    });

    it('shows an image instead of the editor', async () => {
      await mount();
      await press(fileRow('logo.png').querySelector('button'));
      expect(code()).toBeNull();
      expect(host.querySelector('img')?.getAttribute('src')).toBe(
        `/api/v1/overlays/${mine('board')}/raw/logo.png`,
      );
    });

    it('counts and marks an unsaved file', async () => {
      await mount();
      await type(code(), '<p>new</p>');
      expect(saveStatus()).toBe('1 unsaved change');
      expect(header().textContent).not.toContain('unsaved');
      expect(fileRow('index.njk').querySelector('[aria-label="unsaved"]')).not.toBeNull();
      expect(button(header(), 'Save')?.disabled).toBe(false);
    });

    it('keeps the unsaved count in the panel header while the preview shows', async () => {
      api.previewOverlay.mockResolvedValue({ id: 'p1', url: '/o/_preview/p1/', error: null });
      await mount();
      await type(code(), '<p>new</p>');
      await press(button(host.querySelector('[aria-label="View"]')!, 'Preview'));
      expect(saveStatus()).toBe('1 unsaved change');
    });
  });

  describe('Save', () => {
    it('saves the unsaved files and says so', async () => {
      await mount();
      await type(code(), '<p>new</p>');
      await press(button(header(), 'Save'));
      expect(api.saveFile).toHaveBeenCalledWith(mine('board'), 'index.njk', {
        content: '<p>new</p>',
        expectedEtag: 'e-index.njk',
      });
      expect(saveStatus()).toBe('Saved');
    });

    it('saves on Cmd/Ctrl-S', async () => {
      await mount();
      await type(code(), 'x');
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 's', metaKey: true, cancelable: true }),
        );
      });
      await settle();
      expect(api.saveFile).toHaveBeenCalledOnce();
    });

    it('says which file was not saved and why', async () => {
      api.saveFile.mockRejectedValue(new ApiError(413, 'x', 'limit', 'The file is too large'));
      await mount();
      await type(code(), 'x');
      await press(button(header(), 'Save'));
      expect(header().querySelector('[role="alert"]')?.textContent).toBe(
        'index.njk not saved: The file is too large',
      );
      expect(saveStatus()).toBe('1 unsaved change');
    });

    it('asks about a conflict, and overwrites when told to', async () => {
      api.saveFile.mockRejectedValueOnce(new ApiError(409, 'x', 'conflict', 'changed'));
      await mount();
      await type(code(), 'x');
      await press(button(header(), 'Save'));
      expect(dialog()?.textContent).toContain(
        'index.njk was changed elsewhere since you opened it.',
      );
      await press(button(dialog()!, 'Overwrite'));
      expect(api.saveFile).toHaveBeenLastCalledWith(mine('board'), 'index.njk', {
        content: 'x',
        expectedEtag: 'e-index.njk',
        force: true,
      });
      expect(dialog()).toBeNull();
      expect(saveStatus()).not.toContain('unsaved');
    });

    it('keeps a conflicting file unsaved on Keep editing', async () => {
      api.saveFile.mockRejectedValueOnce(new ApiError(409, 'x', 'conflict', 'changed'));
      await mount();
      await type(code(), 'x');
      await press(button(header(), 'Save'));
      await press(button(dialog()!, 'Keep editing'));
      expect(dialog()).toBeNull();
      expect(saveStatus()).toBe('1 unsaved change');
    });

    it('moves to the new address when the slug changes', async () => {
      await mount();
      await type(setting('slug'), 'tower');
      await press(button(header(), 'Save'));
      expect(api.updateSettings).toHaveBeenCalledWith(mine('board'), { slug: 'tower' });
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/overlays/${mine('tower')}`, true);
    });
  });

  describe('settings', () => {
    it('shows the saved settings and the style, without the OBS URL', async () => {
      await mount();
      expect(setting('name').value).toBe('Standings tower');
      expect(setting('width').value).toBe('400');
      expect((setting('stylePath') as unknown as HTMLSelectElement).value).toBe('');
      const settings = host.querySelector('section[aria-label="Settings"]')!;
      expect(settings.textContent).not.toContain(`${location.origin}/o/`);
      expect([...settings.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
        'Copy URL',
      );
    });

    it('shows the OBS URL and Copy URL in the sub-header, before Save', async () => {
      await mount();
      const buttons = [...header().querySelectorAll('button')].map((b) => b.textContent);
      expect(header().textContent).toContain('OBS URL');
      expect(header().querySelector('span[title]')?.textContent).toBe(
        `${location.origin}/o/${mine('board')}/••••••/`,
      );
      expect(buttons.indexOf('Copy URL')).toBeGreaterThan(-1);
      expect(buttons.indexOf('Copy URL')).toBeLessThan(buttons.indexOf('Save'));
    });

    it('keeps the saved slug in the OBS URL while a new slug is unsaved', async () => {
      await mount();
      await type(setting('slug'), 'tower');
      expect(header().querySelector('span[title]')?.textContent).toBe(
        `${location.origin}/o/${mine('board')}/••••••/`,
      );
    });

    it('marks a changed field and counts the settings once', async () => {
      await mount();
      await type(setting('name'), 'Tower');
      await type(setting('height'), '');
      expect(saveStatus()).toBe('1 unsaved change');
      expect(
        setting('name').closest('label')?.querySelector('[aria-label="unsaved"]'),
      ).not.toBeNull();
    });

    it('says why the settings cannot be saved, and saves nothing', async () => {
      await mount();
      await type(setting('width'), '9000');
      expect(host.querySelector('section[aria-label="Settings"] [role="alert"]')?.textContent).toBe(
        'Width: a whole number from 1 to 7680',
      );
      await press(button(header(), 'Save'));
      expect(api.updateSettings).not.toHaveBeenCalled();
      expect(header().querySelector('[role="alert"]')?.textContent).toBe(
        'Width: a whole number from 1 to 7680',
      );
    });

    it('sends only the changed settings', async () => {
      await mount();
      await act(async () => {
        const style = setting('stylePath') as unknown as HTMLSelectElement;
        style.value = mine('hex');
        style.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await press(button(header(), 'Save'));
      expect(api.updateSettings).toHaveBeenCalledWith(mine('board'), { stylePath: mine('hex') });
    });
  });

  describe('files', () => {
    it('adds a new, unsaved file and opens it', async () => {
      await mount();
      await press(host.querySelector('button[aria-label="New file"]') as HTMLButtonElement);
      await type(dialog()!.querySelector('input[name="path"]') as HTMLInputElement, 'script.js');
      await act(async () => dialog()!.querySelector('form')!.requestSubmit());
      await settle();
      expect(dialog()).toBeNull();
      expect(code().dataset.path).toBe('script.js');
      expect(fileRow('script.js').textContent).toContain('new');
      expect(saveStatus()).toBe('1 unsaved change');
    });

    it('refuses a path the server would refuse', async () => {
      await mount();
      await press(host.querySelector('button[aria-label="New file"]') as HTMLButtonElement);
      await type(dialog()!.querySelector('input[name="path"]') as HTMLInputElement, '_secret.css');
      await act(async () => dialog()!.querySelector('form')!.requestSubmit());
      await settle();
      expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(
        /cannot start with "_"/,
      );
    });

    it('formats the open template from the Format button', async () => {
      await mount();
      await press(button(host, 'Format'));
      expect(cm.handle.format).toHaveBeenCalledTimes(1);
    });

    it('renames a file and forgets its editor state', async () => {
      api.renameFile.mockResolvedValue([
        file('index.njk'),
        file('main.css', 'p {}'),
        file('logo.png', null),
      ]);
      await mount();
      await press(
        fileRow('style.css').querySelector(
          'button[aria-label="Actions for style.css"]',
        ) as HTMLButtonElement,
      );
      await press(button(fileRow('style.css'), 'Rename'));
      await type(dialog()!.querySelector('input[name="path"]') as HTMLInputElement, 'main.css');
      await act(async () => dialog()!.querySelector('form')!.requestSubmit());
      await settle();
      expect(api.renameFile).toHaveBeenCalledWith(mine('board'), 'style.css', 'main.css');
      expect(cm.handle.forget).toHaveBeenCalledWith('style.css');
      expect(fileRow('main.css')).toBeDefined();
    });

    it('asks before deleting a file, warning about unsaved changes', async () => {
      api.deleteFile.mockResolvedValue([file('index.njk'), file('logo.png', null)]);
      await mount();
      await press(fileRow('style.css').querySelector('button') as HTMLButtonElement);
      await type(code(), 'changed');
      await press(
        fileRow('style.css').querySelector(
          'button[aria-label="Actions for style.css"]',
        ) as HTMLButtonElement,
      );
      await press(button(fileRow('style.css'), 'Delete'));
      expect(dialog()?.textContent).toContain('Its unsaved changes will be lost too.');
      await press(button(dialog()!, 'Delete'));
      expect(api.deleteFile).toHaveBeenCalledWith(mine('board'), 'style.css');
      expect(fileRow('style.css')).toBeUndefined();
    });

    it('offers no rename or delete for the entry', async () => {
      await mount();
      expect(fileRow('index.njk').querySelector('button[aria-label^="Actions"]')).toBeNull();
    });

    const choose = async (files: File[]) => {
      const input = host.querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(input, 'files', { configurable: true, value: files });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await settle();
    };

    it('uploads new files at once', async () => {
      api.uploadFiles.mockResolvedValue({ saved: [] });
      await mount();
      const font = new File(['w'], 'font.woff2');
      await choose([font]);
      expect(dialog()).toBeNull();
      expect(api.uploadFiles).toHaveBeenCalledWith(mine('board'), [font]);
    });

    it('uploads a file under a name the server takes', async () => {
      api.uploadFiles.mockResolvedValue({ saved: [] });
      await mount();
      await choose([new File(['png'], 'Schedule view@1x.png', { type: 'image/png' })]);
      const sent = api.uploadFiles.mock.calls[0][1] as File[];
      expect(sent.map((f) => [f.name, f.type])).toEqual([['Schedule-view-1x.png', 'image/png']]);
    });

    it('asks before a renamed upload replaces the file it would become', async () => {
      api.uploadFiles.mockResolvedValue({ saved: [] });
      await mount();
      await choose([new File(['p {}'], '_style.css')]);
      expect(dialog()?.textContent).toContain('Uploading replaces style.css.');
    });

    it('asks before an upload replaces a file', async () => {
      api.uploadFiles.mockResolvedValue({ saved: [] });
      await mount();
      const css = new File(['p { color: red }'], 'style.css');
      await choose([css]);
      expect(dialog()?.textContent).toContain('Uploading replaces style.css.');
      expect(api.uploadFiles).not.toHaveBeenCalled();
      await press(button(dialog()!, 'Upload'));
      expect(api.uploadFiles).toHaveBeenCalledWith(mine('board'), [css]);
    });
  });

  describe("the style's files", () => {
    const styleRows = () =>
      [
        ...host.querySelectorAll('section[aria-label="Style files"] li button'),
      ] as HTMLButtonElement[];

    beforeEach(() => {
      api.getOverlay.mockResolvedValue({ ...DATA, meta: meta({ stylePath: mine('hex') }) });
      styleApi.getStyle.mockResolvedValue({
        meta: {
          id: 1,
          slug: 'hex',
          path: mine('hex'),
          name: 'Hexagon',
          createdAt: 1,
          updatedAt: 1,
          ...OWNED,
        },
        files: [file('style.css', 'body {}'), file('logo.svg', '<svg/>')],
        overlays: [],
      });
    });

    it("lists the attached style's files under the overlay's, without style.css", async () => {
      await mount();
      const section = host.querySelector('section[aria-label="Style files"]')!;
      expect(section.querySelector('h3')?.textContent).toBe('Style · Hexagon');
      expect(styleRows().map((b) => b.textContent?.split(/\d/)[0])).toEqual(['logo.svg']);
      expect(
        host.querySelector('ul[aria-label="Overlay files"]')!.compareDocumentPosition(section),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('inserts an asset at the cursor, switching from the preview to the editor', async () => {
      api.previewOverlay.mockResolvedValue({ id: 'p1', url: '/o/_preview/p1/', error: null });
      await mount();
      await press(button(host.querySelector('[aria-label="View"]')!, 'Preview'));
      await press(styleRows()[0]);
      expect(
        button(host.querySelector('[aria-label="View"]')!, 'Editor')?.getAttribute('aria-pressed'),
      ).toBe('true');
      expect(cm.handle.insert).toHaveBeenCalledWith('<img src="_style/logo.svg" alt="logo">');
    });
  });

  describe('leaving', () => {
    it('asks before following a link with unsaved changes, and stays when told to', async () => {
      await mount();
      await type(code(), 'x');
      await press(
        header().querySelector('a[href="/stream-control/overlays"]') as HTMLAnchorElement,
      );
      expect(dialog()?.textContent).toContain('Leave without saving 1 change?');
      await press(button(dialog()!, 'Stay'));
      expect(dialog()).toBeNull();
      expect(nav.route).not.toHaveBeenCalled();
    });

    it('follows the link when told to leave', async () => {
      await mount();
      await type(code(), 'x');
      await press(
        header().querySelector('a[href="/stream-control/overlays"]') as HTMLAnchorElement,
      );
      await press(button(dialog()!, 'Leave'));
      expect(nav.route).toHaveBeenCalledWith('/stream-control/overlays');
    });

    it('does not ask when nothing is unsaved', async () => {
      await mount();
      await press(
        header().querySelector('a[href="/stream-control/overlays"]') as HTMLAnchorElement,
      );
      expect(dialog()).toBeNull();
    });
  });

  describe('preview', () => {
    const RESULT = { id: 'p1', url: '/o/_preview/p1/', error: null };
    const frame = () =>
      host.querySelector('iframe[title="Overlay preview"]') as HTMLIFrameElement | null;
    // The first render starts a tick or two after the click: wait for the request, then for its answer.
    const showPreview = async () => {
      await press(button(host.querySelector('[aria-label="View"]')!, 'Preview'));
      await vi.waitFor(() => expect(api.previewOverlay).toHaveBeenCalled());
      await settle();
    };

    it('renders nothing while the editor shows', async () => {
      await mount();
      expect(api.previewOverlay).not.toHaveBeenCalled();
      expect(frame()).toBeNull();
    });

    it('renders the overlay at once when the preview is shown, and remembers the choice', async () => {
      api.previewOverlay.mockResolvedValue(RESULT);
      await mount();
      await showPreview();
      expect(api.previewOverlay).toHaveBeenCalledWith(mine('board'), {}, undefined);
      expect(frame()?.getAttribute('src')).toBe('/o/_preview/p1/');
      expect(localStorage.getItem('iengineer.overlayEditor.view')).toBe('preview');
    });

    it('draws a sized overlay at its size', async () => {
      api.previewOverlay.mockResolvedValue(RESULT);
      await mount();
      await showPreview();
      expect(frame()?.style.width).toBe('400px');
      expect(frame()?.style.height).toBe('900px');
    });

    it('uses sample data when asked, and remembers it', async () => {
      api.previewOverlay.mockResolvedValue(RESULT);
      await mount();
      await showPreview();
      await press(button(host.querySelector('[aria-label="Data"]')!, 'Sample'));
      expect(frame()?.getAttribute('src')).toBe('/o/_preview/p1/?source=sample');
      expect(localStorage.getItem('iengineer.overlayEditor.source')).toBe('sample');
    });

    it('renders the unsaved edits again 500 ms after they stop, in the same session', async () => {
      api.previewOverlay.mockResolvedValue(RESULT);
      await mount();
      await showPreview();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await type(code(), '<p>edited</p>');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(499);
      });
      expect(api.previewOverlay).toHaveBeenCalledOnce();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(api.previewOverlay).toHaveBeenLastCalledWith(
        mine('board'),
        { 'index.njk': '<p>edited</p>' },
        'p1',
      );
    });

    it('shows a render error with its place, and jumps to it in the editor', async () => {
      api.previewOverlay.mockResolvedValue({
        ...RESULT,
        error: { message: 'unexpected token', file: 'style.css', line: 12, column: 3 },
      });
      await mount();
      await showPreview();
      const bar = button(host, 'style.css:12  unexpected token');
      expect(bar).toBeDefined();
      expect(button(host.querySelector('[aria-label="View"]')!, 'Preview ⚠')).toBeDefined();
      await press(bar);
      expect(code().dataset.path).toBe('style.css');
      expect(cm.handle.jump).toHaveBeenCalledWith(12, 3);
    });

    it('says why the preview could not be rendered', async () => {
      api.previewOverlay.mockRejectedValue(new TypeError('Failed to fetch'));
      await mount();
      await showPreview();
      expect(host.querySelector('section[aria-label="Editor"] [role="alert"]')?.textContent).toBe(
        "Couldn't reach the server",
      );
    });

    it('opens a file in the editor when it is chosen from the list', async () => {
      api.previewOverlay.mockResolvedValue(RESULT);
      await mount();
      await showPreview();
      await press(fileRow('style.css').querySelector('button'));
      expect(
        button(host.querySelector('[aria-label="View"]')!, 'Editor')?.getAttribute('aria-pressed'),
      ).toBe('true');
      expect(code().dataset.path).toBe('style.css');
    });
  });

  describe('side tabs', () => {
    const tab = (name: string) =>
      [...host.querySelectorAll('[role="tab"]')].find(
        (t) => t.textContent === name,
      ) as HTMLButtonElement;
    const insertDataVersion = async () => {
      await press(host.querySelector('button[aria-label="Open meta"]') as HTMLButtonElement);
      await press(host.querySelector('button[title="meta.dataVersion"]') as HTMLButtonElement);
    };

    it('shows Files first, with Fields, Metrics and Utility beside it', async () => {
      await mount();
      expect(
        [...host.querySelectorAll('[role="tab"]')].map((t) => [
          t.textContent,
          t.getAttribute('aria-selected'),
        ]),
      ).toEqual([
        ['Files', 'true'],
        ['Fields', 'false'],
        ['Metrics', 'false'],
        ['Utility', 'false'],
      ]);
      expect(host.querySelector('[role="tabpanel"] ul[aria-label="Overlay files"]')).not.toBeNull();
    });

    it('moves between tabs with the arrow keys and remembers the choice', async () => {
      await mount();
      await act(async () => {
        tab('Files').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
        );
      });
      expect(tab('Fields').getAttribute('aria-selected')).toBe('true');
      expect(localStorage.getItem('iengineer.overlayEditor.sideTab')).toBe('fields');
      await act(async () => {
        tab('Fields').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      });
      expect(tab('Utility').getAttribute('aria-selected')).toBe('true');
    });

    it('reads no overlay data for the Utility tab', async () => {
      await mount();
      await press(tab('Utility'));
      expect(api.readOverlayData).not.toHaveBeenCalled();
    });

    it('inserts a Utility entry by the cursor context, switching from the preview to the editor', async () => {
      api.previewOverlay.mockResolvedValue({ id: 'p1', url: '/o/_preview/p1/', error: null });
      await mount();
      await press(button(host.querySelector('[aria-label="View"]')!, 'Preview'));
      await press(tab('Utility'));
      await press(
        host.querySelector(
          'section[aria-label="App filters"] button[aria-expanded]',
        ) as HTMLButtonElement,
      );
      await press(
        host.querySelector(
          'section[aria-label="App filters"] button[title^="Seconds as HH:mm:ss"]',
        ) as HTMLButtonElement,
      );
      expect(
        button(host.querySelector('[aria-label="View"]')!, 'Editor')?.getAttribute('aria-pressed'),
      ).toBe('true');
      const choose = cm.handle.insertTemplate.mock.calls[0]?.[0] as (inTag: boolean) => string;
      expect(choose(false)).toBe('{{ [[value]] | hms }}');
      expect(choose(true)).toBe(' | hms');
    });

    it('inserts a tag outside a tag even when the cursor is inside one', async () => {
      await mount();
      await press(tab('Utility'));
      await press(
        host.querySelector('section[aria-label="Tags"] button[aria-expanded]') as HTMLButtonElement,
      );
      await press(
        host.querySelector(
          'section[aria-label="Tags"] button[title^="Shows its content only"]',
        ) as HTMLButtonElement,
      );
      const choose = cm.handle.insertTemplate.mock.calls[0]?.[0] as (inTag: boolean) => string;
      expect(choose(true)).toBe('{% if [[condition]] %}[[selection]]{% endif %}');
    });

    it('reads the overlay data only while Fields or Metrics shows', async () => {
      await mount();
      expect(api.readOverlayData).not.toHaveBeenCalled();
      await press(tab('Fields'));
      await vi.waitFor(() =>
        expect(api.readOverlayData).toHaveBeenCalledWith('live', null, mine('board')),
      );
    });

    it('reads sample data when the preview uses it', async () => {
      localStorage.setItem('iengineer.overlayEditor.source', 'sample');
      await mount();
      await press(tab('Fields'));
      await vi.waitFor(() =>
        expect(api.readOverlayData).toHaveBeenCalledWith('sample', null, mine('board')),
      );
    });

    it('inserts a snippet at the cursor, switching from the preview to the editor', async () => {
      api.previewOverlay.mockResolvedValue({ id: 'p1', url: '/o/_preview/p1/', error: null });
      await mount();
      await press(button(host.querySelector('[aria-label="View"]')!, 'Preview'));
      await press(tab('Fields'));
      await insertDataVersion();
      expect(
        button(host.querySelector('[aria-label="View"]')!, 'Editor')?.getAttribute('aria-pressed'),
      ).toBe('true');
      expect(cm.handle.insert).toHaveBeenCalledWith('{{ meta.dataVersion }}');
    });

    it('opens the entry first when an image is open', async () => {
      await mount();
      await press(fileRow('logo.png').querySelector('button'));
      await press(tab('Fields'));
      await insertDataVersion();
      expect(code().dataset.path).toBe('index.njk');
      expect(cm.handle.insert).toHaveBeenCalledWith('{{ meta.dataVersion }}');
    });
  });

  describe('as a viewer', () => {
    const styleRows = () =>
      [
        ...host.querySelectorAll('section[aria-label="Style files"] li button'),
      ] as HTMLButtonElement[];

    beforeEach(() => {
      api.getOverlay.mockResolvedValue({
        ...DATA,
        meta: meta({ ...SHARED, stylePath: mine('hex') }),
      });
      styleApi.getStyle.mockResolvedValue({
        meta: {
          id: 1,
          slug: 'hex',
          path: mine('hex'),
          name: 'Hexagon',
          createdAt: 1,
          updatedAt: 1,
          ...SHARED,
        },
        files: [file('style.css', 'body {}'), file('logo.svg', '<svg/>')],
        overlays: [],
      });
    });

    it('says who shares the overlay', async () => {
      await mount();
      expect(host.querySelector('section[aria-label="Shared with you"]')?.textContent).toContain(
        'Shared by Ana. You can view it and make your own copy.',
      );
    });

    it('has no Save or Share, but keeps the OBS URL', async () => {
      await mount();
      expect([button(header(), 'Save'), button(header(), 'Share')]).toEqual([undefined, undefined]);
      expect(button(header(), 'Copy URL')).toBeDefined();
    });

    it('opens files read-only, with no file actions', async () => {
      await mount();
      expect(code().readOnly).toBe(true);
      expect(host.querySelector('button[aria-label="New file"]')).toBeNull();
      expect(host.querySelector('button[aria-label="Upload files"]')).toBeNull();
      expect(host.querySelector('button[aria-label^="Actions for"]')).toBeNull();
      await press(fileRow('style.css').querySelector('button'));
      expect(code().dataset.path).toBe('style.css');
    });

    it('disables the settings', async () => {
      await mount();
      expect(
        host.querySelector('section[aria-label="Settings"] fieldset')?.hasAttribute('disabled'),
      ).toBe(true);
    });

    it('inserts nothing from the references', async () => {
      await mount();
      await press(styleRows()[0]);
      expect(cm.handle.insert).not.toHaveBeenCalled();
    });

    it('still previews', async () => {
      api.previewOverlay.mockResolvedValue({ id: 'p1', url: '/o/_preview/p1/', error: null });
      await mount();
      await press(button(host.querySelector('[aria-label="View"]')!, 'Preview'));
      await vi.waitFor(() =>
        expect(api.previewOverlay).toHaveBeenCalledWith(mine('board'), {}, undefined),
      );
    });

    it('makes a copy and opens it', async () => {
      api.duplicateOverlay.mockResolvedValue(meta({ slug: 'board-copy' }));
      await mount();
      await press(
        button(host.querySelector('section[aria-label="Shared with you"]')!, 'Make a copy'),
      );
      expect(dialog()?.getAttribute('aria-label')).toBe('Copy Standings tower');
      await act(async () => dialog()!.querySelector('form')!.requestSubmit());
      await settle();
      expect(api.duplicateOverlay).toHaveBeenCalledWith(mine('board'), {
        newSlug: 'board-copy',
        newName: 'Standings tower (copy)',
      });
      expect(nav.route).toHaveBeenCalledWith(`/stream-control/overlays/${mine('board-copy')}`);
    });
  });

  describe('as the owner', () => {
    it('opens the share dialog from the sub-header', async () => {
      await mount();
      await press(button(header(), 'Share'));
      expect(dialog()?.getAttribute('aria-label')).toBe('Share Standings tower');
    });

    it('labels a style shared with the owner by who shares it', async () => {
      api.getOverlay.mockResolvedValue({
        ...DATA,
        styles: [
          { path: mine('hex'), name: 'Hexagon', ...MY_STYLE },
          { path: theirs('team'), name: 'Team colours', owner: THEM, access: 'viewer' },
        ],
      });
      await mount();
      const options = [...setting('stylePath').querySelectorAll('option')].map(
        (o) => o.textContent,
      );
      expect(options).toEqual(['No style', 'Hexagon', 'Team colours · shared by Ana']);
    });
  });
});
