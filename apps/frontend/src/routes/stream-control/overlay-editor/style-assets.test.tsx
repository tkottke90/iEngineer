import type { EditorData, EditorFile, OverlayMeta, StyleEditorData } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OverlayEditor, type EditorApi } from '@/models/overlay-editor.model';
import { StyleAssets } from './style-assets';
import { MY_STYLE, OWNED, mine } from '@/testing/ownership';

function file(path: string, content: string | null = `/* ${path} */`): EditorFile {
  return {
    path,
    contentType: content === null ? 'image/png' : 'text/plain',
    size: 2048,
    etag: `e-${path}`,
    text: content !== null,
    content,
    updatedAt: 1,
  };
}

function meta(over: Partial<OverlayMeta> = {}): OverlayMeta {
  return {
    id: 1,
    slug: 'board',
    name: 'Board',
    width: null,
    height: null,
    pollMs: 1000,
    live: true,
    stylePath: mine('team'),
    createdAt: 1,
    updatedAt: 1,
    ...OWNED,
    path: mine('board'),
    ...over,
  };
}

const DATA: EditorData = {
  meta: meta(),
  files: [file('index.njk', '<p></p>'), file('style.css', 'p {}'), file('logo.png', null)],
  styles: [
    { path: mine('team'), name: 'Team colours', ...MY_STYLE },
    { path: mine('plain'), name: 'Plain', ...MY_STYLE },
  ],
};

function style(slug: string, paths: string[]): StyleEditorData {
  return {
    meta: { id: 1, slug, path: mine(slug), name: slug, createdAt: 1, updatedAt: 1, ...OWNED },
    files: paths.map((p) => file(p)),
    overlays: [],
  };
}

async function loadedEditor(over: Partial<OverlayMeta> = {}) {
  const api = {
    getOverlay: vi.fn().mockResolvedValue({ ...DATA, meta: meta(over) }),
    saveFile: vi.fn(),
    renameFile: vi.fn(),
    deleteFile: vi.fn(),
    uploadFiles: vi.fn(),
    getAgentChanges: vi.fn(async () => []),
    restoreFiles: vi.fn(),
    updateSettings: vi.fn(),
  } as unknown as EditorApi;
  const editor = new OverlayEditor(mine('board'), api);
  await editor.load();
  return editor;
}

describe('StyleAssets', () => {
  let host: HTMLDivElement;
  let onInsert: ReturnType<typeof vi.fn<(text: string) => void>>;
  let read: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    onInsert = vi.fn<(text: string) => void>();
    read = vi
      .fn()
      .mockResolvedValue(
        style('team', ['style.css', 'logo.svg', 'fonts/orbitron.woff2', 'bg.png']),
      );
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const mount = async (editor: OverlayEditor) => {
    await act(async () =>
      render(<StyleAssets editor={editor} onInsert={onInsert} read={read as never} />, host),
    );
    await settle();
  };
  const rows = () => [...host.querySelectorAll('li button')] as HTMLButtonElement[];
  const names = () => rows().map((b) => b.querySelector('span')?.textContent);

  it("lists the style's files by path, without style.css", async () => {
    await mount(await loadedEditor());
    expect(read).toHaveBeenCalledWith(mine('team'));
    expect(names()).toEqual(['bg.png', 'fonts/orbitron.woff2', 'logo.svg']);
  });

  it('links the heading to the style', async () => {
    await mount(await loadedEditor());
    const link = host.querySelector('h3 a') as HTMLAnchorElement;
    expect(host.querySelector('h3')?.textContent).toBe('Style · Team colours');
    expect(link.getAttribute('href')).toBe(`/stream-control/styles/${mine('team')}`);
  });

  it('says how to get files when no style is chosen', async () => {
    await mount(await loadedEditor({ stylePath: null }));
    expect(host.textContent).toBe('No style. Choose one in Settings to use its files here.');
    expect(read).not.toHaveBeenCalled();
  });

  it('says when the style has nothing but style.css', async () => {
    read.mockResolvedValue(style('team', ['style.css']));
    await mount(await loadedEditor());
    expect(host.textContent).toContain('Team colours has no other files.');
  });

  it('says it is loading until the style answers', async () => {
    read.mockReturnValue(new Promise(() => {}));
    await mount(await loadedEditor());
    expect(host.textContent).toContain('Loading Team colours…');
  });

  it('says why the files could not be read, and retries', async () => {
    read.mockRejectedValueOnce(new TypeError('offline'));
    await mount(await loadedEditor());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't read Team colours",
    );
    await act(async () =>
      (host.querySelector('[role="alert"] button') as HTMLButtonElement).click(),
    );
    await settle();
    expect(names()).toEqual(['bg.png', 'fonts/orbitron.woff2', 'logo.svg']);
  });

  it('follows the Style chosen in Settings, before Save', async () => {
    const editor = await loadedEditor();
    await mount(editor);
    read.mockResolvedValue(style('plain', ['style.css', 'mark.svg']));
    await act(async () => editor.setSetting('stylePath', mine('plain')));
    await settle();
    expect(read).toHaveBeenLastCalledWith(mine('plain'));
    expect(host.querySelector('h3')?.textContent).toBe('Style · Plain');
    expect(names()).toEqual(['mark.svg']);
  });

  it('drops an answer for a style no longer chosen', async () => {
    let answerTeam: (data: StyleEditorData) => void = () => {};
    read.mockImplementation((path: string) =>
      path === mine('team')
        ? new Promise((resolve) => (answerTeam = resolve))
        : Promise.resolve(style('plain', ['mark.svg'])),
    );
    const editor = await loadedEditor();
    await mount(editor);
    await act(async () => editor.setSetting('stylePath', mine('plain')));
    await settle();
    await act(async () => answerTeam(style('team', ['logo.svg'])));
    await settle();
    expect(names()).toEqual(['mark.svg']);
  });

  it('inserts an image into the open template, the snippet also its tooltip', async () => {
    await mount(await loadedEditor());
    const logo = rows().find((b) => b.textContent?.startsWith('logo.svg'))!;
    expect(logo.title).toBe('<img src="_style/logo.svg" alt="logo">');
    await act(async () => logo.click());
    expect(onInsert).toHaveBeenCalledWith('<img src="_style/logo.svg" alt="logo">');
  });

  it("inserts url() when the overlay's CSS is open", async () => {
    const editor = await loadedEditor();
    editor.open('style.css');
    await mount(editor);
    await act(async () =>
      rows()
        .find((b) => b.textContent?.startsWith('logo.svg'))!
        .click(),
    );
    expect(onInsert).toHaveBeenCalledWith('url("_style/logo.svg")');
  });

  it('updates the tooltips when another file is opened', async () => {
    const editor = await loadedEditor();
    await mount(editor);
    await act(async () => editor.open('style.css'));
    expect(rows().find((b) => b.textContent?.startsWith('logo.svg'))!.title).toBe(
      'url("_style/logo.svg")',
    );
  });

  it('inserts for index.njk when an image is open, since the page opens it first', async () => {
    const editor = await loadedEditor();
    editor.open('logo.png');
    await mount(editor);
    await act(async () =>
      rows()
        .find((b) => b.textContent?.startsWith('fonts/orbitron.woff2'))!
        .click(),
    );
    expect(onInsert.mock.calls[0][0]).toMatch(/^<style>@font-face \{ font-family: "orbitron";/);
  });
});
