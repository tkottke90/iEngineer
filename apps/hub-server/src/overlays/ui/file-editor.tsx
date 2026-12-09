import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { EditorFile, EditorResult, PreviewResult } from '../editor-api.js';
import type { RenderErrorInfo } from '../render.js';
import { CodeEditor, type EditorHandle } from './code-editor.js';
import { PreviewPane } from './preview-pane.js';

const NEW_FILE_CONTENT: Record<string, string> = {
  njk: '{# Nunjucks partial: include it with {% include "name.njk" %} #}\n',
  css: '/* styles */\n',
  js: '// Runs in the overlay page. React to data with:\n// addEventListener("iengineer:update", (e) => { const data = e.detail; });\n',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>\n',
  json: '{}\n',
};

/** Unwrap an action call: `{ ok: true, data }` or a user-facing error string. */
export function unwrap<T>(
  r: { ok: true; data: unknown } | { ok: false; error: Error },
): EditorResult<T> {
  if (!r.ok) return { ok: false, code: 'request', error: r.error.message };
  return (
    (r.data as EditorResult<T> | undefined) ?? {
      ok: false,
      code: 'request',
      error: 'Empty response',
    }
  );
}

const SPLIT_KEY = 'iengineer.overlayEditor.split';
const clampSplit = (r: number) => Math.min(0.85, Math.max(0.15, r));

/**
 * Editor/panel split as a fraction of the column height, dragged with the
 * pointer or the arrow keys and remembered in this browser.
 */
function useSplit(initial = 0.5) {
  const [ratio, setRatio] = useState(initial);
  const column = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      const stored = Number(localStorage.getItem(SPLIT_KEY));
      if (stored) setRatio(clampSplit(stored));
    } catch {
      // Storage unavailable: keep the default.
    }
  }, []);
  const persist = (r: number) => {
    try {
      localStorage.setItem(SPLIT_KEY, String(r));
    } catch {
      // Not remembered; the split still applies.
    }
  };
  const onPointerDown = (e: PointerEvent) => {
    const el = column.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    // Capture keeps the drag going over the preview iframe.
    handle.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    let last = ratio;
    const move = (ev: PointerEvent) => {
      last = clampSplit((ev.clientY - rect.top) / rect.height);
      setRatio(last);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      persist(last);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowUp' ? -0.05 : e.key === 'ArrowDown' ? 0.05 : 0;
    if (!step) return;
    e.preventDefault();
    const next = clampSplit(ratio + step);
    setRatio(next);
    persist(next);
  };
  return { ratio, column, onPointerDown, onKeyDown };
}

/** Server calls the editor makes; the page binds them to its own actions. */
export interface FileEditorActions {
  save(p: {
    path: string;
    content: string;
    expectedEtag: string | null;
    force?: boolean;
  }): Promise<EditorResult<EditorFile>>;
  list(): Promise<EditorResult<EditorFile[]>>;
  rename(from: string, to: string): Promise<EditorResult<EditorFile[]>>;
  remove(path: string): Promise<EditorResult<EditorFile[]>>;
  /** Layer the unsaved buffers into a preview session (reusing `previewId` while alive). */
  preview(
    buffers: Record<string, string>,
    previewId: string | undefined,
  ): Promise<EditorResult<PreviewResult>>;
}

export interface EditorPanel {
  id: string;
  label: string;
  /** Scroll the panel body (forms); off for panels that manage their own scrolling. */
  scroll?: boolean;
  render(api: { insert(text: string): void }): ComponentChildren;
}

interface Props {
  title: string;
  back: { href: string; label: string };
  /** Extra header content (URLs, links) between the title and the Save button. */
  header?: ComponentChildren;
  /** The entry file: shown first, never renamed or deleted. */
  entry: string;
  files: EditorFile[];
  actions: FileEditorActions;
  uploadUrl: string;
  /** URL of a saved file, for image previews. */
  fileUrl(path: string, etag: string): string;
  newFileHint: string;
  /** Values that, when changed, refresh the preview (e.g. the attached style). */
  previewDeps?: unknown[];
  previewSize: { width: number | null; height: number | null };
  /** Shown above the preview frame (e.g. which overlay renders a style). */
  previewHeader?: ComponentChildren;
  /** Replaces the preview frame (e.g. nothing to preview yet). */
  previewEmpty?: ComponentChildren;
  /** Side tabs after Preview. */
  panels?: EditorPanel[];
}

/**
 * The file editor shared by overlays and styles: file list, CodeMirror,
 * dirty tracking, etag-guarded saves, uploads and a live preview of unsaved
 * buffers.
 */
export function FileEditor(props: Props) {
  const { entry, actions } = props;
  const [files, setFiles] = useState<EditorFile[]>(props.files);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [active, setActive] = useState(entry);
  const [panel, setPanel] = useState('preview');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{
    tone: 'ok' | 'bad' | 'warn' | 'idle';
    text: string;
  } | null>(null);
  const [preview, setPreview] = useState<{
    url: string | null;
    id?: string;
    rev: number;
    error: RenderErrorInfo | null;
  }>({
    url: null,
    rev: 0,
    error: null,
  });
  const editor = useRef<EditorHandle | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const split = useSplit();

  const saved = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  const isDirty = (path: string) =>
    drafts[path] !== undefined && drafts[path] !== saved.get(path)?.content;
  const dirty = files.filter((f) => isDirty(f.path)).map((f) => f.path);
  const current = saved.get(active) ?? files[0];

  // ── Preview: debounce edits, layer unsaved buffers over the saved files ──
  const buffers = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [path, text] of Object.entries(drafts))
      if (text !== saved.get(path)?.content) out[path] = text;
    return out;
  }, [drafts, saved]);
  const previewId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (props.previewEmpty) return;
    const t = setTimeout(async () => {
      const r = await actions.preview(buffers, previewId.current);
      if (r.ok) {
        previewId.current = r.data.id;
        setPreview((p) => ({
          url: r.data.url,
          id: r.data.id,
          rev: p.rev + 1,
          error: r.data.error,
        }));
      } else setStatus({ tone: 'bad', text: `Preview failed: ${r.error}` });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffers, files, Boolean(props.previewEmpty), ...(props.previewDeps ?? [])]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.length) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty.length]);

  const saveFile = useCallback(
    async (path: string, force = false): Promise<boolean> => {
      const file = saved.get(path);
      const content = drafts[path];
      if (!file || content === undefined) return true;
      setSaving(true);
      const r = await actions.save({ path, content, expectedEtag: file.etag, force });
      setSaving(false);
      if (r.ok) {
        setFiles((fs) => fs.map((f) => (f.path === path ? r.data : f)));
        setDrafts((d) => {
          const { [path]: _gone, ...rest } = d;
          return rest;
        });
        setStatus({ tone: 'ok', text: `Saved ${path}` });
        return true;
      }
      if (r.code === 'conflict') {
        if (window.confirm(`${r.error}.\n\nOverwrite it with your version?`))
          return saveFile(path, true);
        setStatus({ tone: 'warn', text: `${path} not saved: ${r.error}` });
        return false;
      }
      setStatus({ tone: 'bad', text: r.error });
      return false;
    },
    [drafts, saved, actions],
  );

  const saveAll = async () => {
    for (const path of dirty) if (!(await saveFile(path))) return;
  };

  // Cmd/Ctrl-S outside the editor too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        void saveAll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const refreshFiles = async () => {
    const r = await actions.list();
    if (r.ok) setFiles(r.data);
  };

  const newFile = async () => {
    const path = window.prompt(props.newFileHint);
    if (!path) return;
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    const r = await actions.save({
      path,
      content: NEW_FILE_CONTENT[ext] ?? '',
      expectedEtag: null,
    });
    if (r.ok) {
      setFiles((fs) => [...fs, r.data]);
      setActive(r.data.path);
    } else setStatus({ tone: 'bad', text: r.error });
  };

  const renameFile = async (from: string) => {
    if (isDirty(from)) return setStatus({ tone: 'warn', text: `Save ${from} before renaming it` });
    const to = window.prompt(`Rename ${from} to:`, from);
    if (!to || to === from) return;
    const r = await actions.rename(from, to);
    if (r.ok) {
      setFiles(r.data);
      if (active === from) setActive(to);
    } else setStatus({ tone: 'bad', text: r.error });
  };

  const deleteFile = async (path: string) => {
    if (!window.confirm(`Delete ${path}?`)) return;
    const r = await actions.remove(path);
    if (r.ok) {
      setFiles(r.data);
      setDrafts(({ [path]: _gone, ...rest }) => rest);
      if (active === path) setActive(entry);
    } else setStatus({ tone: 'bad', text: r.error });
  };

  const uploadFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const body = new FormData();
    for (const f of Array.from(list)) body.append('file', f);
    const res = await fetch(props.uploadUrl, { method: 'POST', body });
    const json = await res.json().catch(() => ({}));
    setStatus(
      res.ok
        ? {
            tone: 'ok',
            text: `Uploaded ${json.saved.map((s: { path: string }) => s.path).join(', ')}`,
          }
        : { tone: 'bad', text: json.error ?? `Upload failed (${res.status})` },
    );
    await refreshFiles();
    if (upload.current) upload.current.value = '';
  };

  const err = preview.error;
  // Errors in files outside this editor (e.g. the overlay a style is previewed
  // with) are shown but cannot be jumped to.
  const errHere = err?.file ? saved.has(err.file) : false;
  const errText = err
    ? `Template error in ${err.file ?? 'template'}${
        err.line !== null ? `:${err.line}:${err.column}` : ''
      } — ${err.message}`
    : '';
  const tabs = [{ id: 'preview', label: 'Preview' }, ...(props.panels ?? [])];
  const activePanel = props.panels?.find((p) => p.id === panel);

  return (
    <div class="editor">
      <header class="editor__bar">
        <a href={props.back.href} class="note">
          ← {props.back.label}
        </a>
        <h1>{props.title}</h1>
        {props.header}
        <button
          type="button"
          class="btn btn--active"
          disabled={dirty.length === 0 || saving}
          onClick={saveAll}
        >
          {dirty.length ? `Save (${dirty.length})` : 'Saved'}
        </button>
      </header>
      {status && <p class={`editor__status tone--${status.tone}`}>{status.text}</p>}

      <div class="editor__body">
        <nav class="editor__files" aria-label="Files">
          <ul>
            {files.map((f) => (
              <li key={f.path} class={f.path === active ? 'is-active' : ''}>
                <button type="button" class="editor__file" onClick={() => setActive(f.path)}>
                  {f.path}
                  {isDirty(f.path) && (
                    <span class="dot" title="Unsaved changes" aria-label="unsaved" />
                  )}
                </button>
                {f.path !== entry && (
                  <span class="editor__file-actions">
                    <button
                      type="button"
                      title={`Rename ${f.path}`}
                      onClick={() => renameFile(f.path)}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      title={`Delete ${f.path}`}
                      onClick={() => deleteFile(f.path)}
                    >
                      ✕
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <div class="editor__file-buttons">
            <button type="button" class="btn" onClick={newFile}>
              New file
            </button>
            <label class="btn">
              Upload
              <input
                ref={upload}
                type="file"
                multiple
                hidden
                onChange={(e) => uploadFiles((e.target as HTMLInputElement).files)}
              />
            </label>
          </div>
        </nav>

        <div class="editor__main" ref={split.column}>
          <section
            class="editor__code"
            aria-label={`Editing ${current?.path ?? ''}`}
            style={{ flexBasis: `${split.ratio * 100}%` }}
          >
            {current?.text ? (
              <CodeEditor
                key={`${props.uploadUrl}/${current.path}`}
                path={current.path}
                value={drafts[current.path] ?? current.content ?? ''}
                onChange={(v) => setDrafts((d) => ({ ...d, [current.path]: v }))}
                onSave={() => void saveFile(current.path)}
                onReady={(h) => (editor.current = h)}
              />
            ) : current ? (
              <div class="editor__binary">
                <p>
                  {current.path} — {current.contentType}, {(current.size / 1024).toFixed(1)} KB
                </p>
                {current.contentType.startsWith('image/') && (
                  <img src={props.fileUrl(current.path, current.etag)} alt={current.path} />
                )}
              </div>
            ) : null}
          </section>

          <div
            class="editor__divider"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize editor and preview"
            aria-valuemin={15}
            aria-valuemax={85}
            aria-valuenow={Math.round(split.ratio * 100)}
            tabIndex={0}
            onPointerDown={split.onPointerDown}
            onKeyDown={split.onKeyDown}
          />

          <aside class="editor__side">
            <div class="tabs" role="tablist">
              {tabs.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={panel === p.id}
                  class={`btn${panel === p.id ? ' btn--active' : ''}`}
                  onClick={() => setPanel(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {err &&
              (errHere ? (
                <button
                  type="button"
                  class="banner banner--bad editor__error"
                  onClick={() => {
                    setActive(err.file!);
                    if (err.line !== null)
                      setTimeout(() => editor.current?.jump(err.line!, err.column), 50);
                  }}
                >
                  {errText}
                </button>
              ) : (
                <p class="banner banner--bad editor__error">{errText}</p>
              ))}
            <div class="editor__panel" hidden={panel !== 'preview'}>
              {props.previewHeader}
              {props.previewEmpty ?? (
                <PreviewPane
                  url={preview.url}
                  revision={preview.rev}
                  width={props.previewSize.width}
                  height={props.previewSize.height}
                />
              )}
            </div>
            {activePanel && (
              <div class={`editor__panel${activePanel.scroll ? ' editor__panel--scroll' : ''}`}>
                {activePanel.render({ insert: (t) => editor.current?.insert(t) })}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
