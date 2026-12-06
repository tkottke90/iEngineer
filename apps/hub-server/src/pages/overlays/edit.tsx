import { useAction } from 'hono-preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { EditorData, EditorFile, EditorResult } from '../../overlays/editor-api.js';
import type { OverlayMeta } from '../../overlays/store.js';
import type { RenderErrorInfo } from '../../overlays/render.js';
import { serverActions, serverLoaders, type PreviewResult } from './edit.server.js';
import { CodeEditor, type EditorHandle } from '../../overlays/ui/code-editor.js';
import { PreviewPane } from '../../overlays/ui/preview-pane.js';
import { FieldReference } from '../../overlays/ui/field-reference.js';

const NEW_FILE_CONTENT: Record<string, string> = {
  njk: '{# Nunjucks partial: include it with {% include "name.njk" %} #}\n',
  css: '/* styles */\n',
  js: '// Runs in the overlay page. React to data with:\n// addEventListener("iengineer:update", (e) => { const data = e.detail; });\n',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>\n',
  json: '{}\n',
};

type Result<T> = EditorResult<T> | undefined;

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

/** Unwrap an action call: `{ ok: true, data }` or a user-facing error string. */
function unwrap<T>(r: { ok: true; data: unknown } | { ok: false; error: Error }): EditorResult<T> {
  if (!r.ok) return { ok: false, code: 'request', error: r.error.message };
  return (r.data as Result<T>) ?? { ok: false, code: 'request', error: 'Empty response' };
}

function Settings({
  meta,
  onSaved,
  onDeleted,
}: {
  meta: OverlayMeta;
  onSaved: (m: OverlayMeta) => void;
  onDeleted: () => void;
}) {
  const update = useAction(serverActions.updateSettings);
  const remove = useAction(serverActions.deleteOverlay);
  const [form, setForm] = useState({
    name: meta.name,
    slug: meta.slug,
    width: meta.width?.toString() ?? '',
    height: meta.height?.toString() ?? '',
    pollMs: String(meta.pollMs),
    live: meta.live,
  });
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  const set = (k: keyof typeof form) => (e: Event) => {
    const t = e.target as HTMLInputElement;
    setForm({ ...form, [k]: t.type === 'checkbox' ? t.checked : t.value });
  };

  return (
    <form
      class="settings"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = unwrap<OverlayMeta>(
          await update.mutate({
            slug: meta.slug,
            settings: {
              name: form.name,
              slug: form.slug,
              width: num(form.width),
              height: num(form.height),
              pollMs: Number(form.pollMs),
              live: form.live,
            },
          }),
        );
        if (r.ok) {
          setMsg({ tone: 'ok', text: 'Saved' });
          onSaved(r.data);
        } else setMsg({ tone: 'bad', text: r.error });
      }}
    >
      <label>
        Name <input value={form.name} onInput={set('name')} required />
      </label>
      <label>
        Slug (URL) <input value={form.slug} onInput={set('slug')} required />
      </label>
      {form.slug !== meta.slug && (
        <p class="tone--warn">Changing the slug changes the OBS URL to /o/{form.slug}/.</p>
      )}
      <div class="settings__row">
        <label>
          Width <input type="number" min={1} value={form.width} onInput={set('width')} />
        </label>
        <label>
          Height <input type="number" min={1} value={form.height} onInput={set('height')} />
        </label>
      </div>
      <label>
        Poll interval (ms){' '}
        <input type="number" min={250} step={50} value={form.pollMs} onInput={set('pollMs')} />
      </label>
      <label class="settings__check">
        <input type="checkbox" checked={form.live} onChange={set('live')} /> Live updates
      </label>
      <div class="settings__row">
        <button class="btn btn--active" type="submit" disabled={update.pending}>
          Save settings
        </button>
        <button
          class="btn btn--danger"
          type="button"
          onClick={async () => {
            if (!window.confirm(`Delete overlay "${meta.name}" and all its files?`)) return;
            const r = unwrap<true>(await remove.mutate({ slug: meta.slug }));
            if (r.ok) onDeleted();
            else setMsg({ tone: 'bad', text: r.error });
          }}
        >
          Delete overlay
        </button>
      </div>
      {msg && <p class={`tone--${msg.tone}`}>{msg.text}</p>}
    </form>
  );
}

function Editor({ data }: { data: EditorData }) {
  const [meta, setMeta] = useState(data.meta!);
  const [files, setFiles] = useState<EditorFile[]>(data.files);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [active, setActive] = useState('index.njk');
  const [panel, setPanel] = useState<'preview' | 'fields' | 'settings'>('preview');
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

  const save = useAction(serverActions.saveFile);
  const rename = useAction(serverActions.renameFile);
  const del = useAction(serverActions.deleteFile);
  const list = useAction(serverActions.listFiles);
  const previewAction = useAction(serverActions.preview);

  const saved = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  const isDirty = (path: string) =>
    drafts[path] !== undefined && drafts[path] !== saved.get(path)?.content;
  const dirty = files.filter((f) => isDirty(f.path)).map((f) => f.path);
  const current = saved.get(active) ?? files[0];
  const obsUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/o/${meta.slug}/`
      : `/o/${meta.slug}/`;

  // ── Preview: debounce edits, layer unsaved buffers over the saved files ──
  const buffers = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [path, text] of Object.entries(drafts))
      if (text !== saved.get(path)?.content) out[path] = text;
    return out;
  }, [drafts, saved]);
  const previewId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = unwrap<PreviewResult>(
        await previewAction.mutate({ slug: meta.slug, buffers, previewId: previewId.current }),
      );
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
  }, [buffers, meta.slug, files]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.length) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty.length]);

  const saveFile = useCallback(
    async (path: string, force = false) => {
      const file = saved.get(path);
      const content = drafts[path];
      if (!file || content === undefined) return true;
      const r = unwrap<EditorFile>(
        await save.mutate({ slug: meta.slug, path, content, expectedEtag: file.etag, force }),
      );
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
    [drafts, saved, meta.slug, save],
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
    const r = unwrap<EditorFile[]>(await list.mutate({ slug: meta.slug }));
    if (r.ok) setFiles(r.data);
  };

  const newFile = async () => {
    const path = window.prompt('New file path (e.g. style.css, parts/name.njk, logo.svg):');
    if (!path) return;
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    const r = unwrap<EditorFile>(
      await save.mutate({
        slug: meta.slug,
        path,
        content: NEW_FILE_CONTENT[ext] ?? '',
        expectedEtag: null,
      }),
    );
    if (r.ok) {
      setFiles((fs) => [...fs, r.data]);
      setActive(r.data.path);
    } else setStatus({ tone: 'bad', text: r.error });
  };

  const renameFile = async (from: string) => {
    if (isDirty(from)) return setStatus({ tone: 'warn', text: `Save ${from} before renaming it` });
    const to = window.prompt(`Rename ${from} to:`, from);
    if (!to || to === from) return;
    const r = unwrap<EditorFile[]>(await rename.mutate({ slug: meta.slug, from, to }));
    if (r.ok) {
      setFiles(r.data);
      if (active === from) setActive(to);
    } else setStatus({ tone: 'bad', text: r.error });
  };

  const deleteFile = async (path: string) => {
    if (!window.confirm(`Delete ${path}?`)) return;
    const r = unwrap<EditorFile[]>(await del.mutate({ slug: meta.slug, path }));
    if (r.ok) {
      setFiles(r.data);
      setDrafts(({ [path]: _gone, ...rest }) => rest);
      if (active === path) setActive('index.njk');
    } else setStatus({ tone: 'bad', text: r.error });
  };

  const uploadFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const body = new FormData();
    for (const f of Array.from(list)) body.append('file', f);
    const res = await fetch(`/api/overlays/${meta.slug}/files`, { method: 'POST', body });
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

  return (
    <div class="editor">
      <header class="editor__bar">
        <a href="/overlays" class="note">
          ← Overlays
        </a>
        <h1>{meta.name}</h1>
        <code class="editor__url">{obsUrl}</code>
        <button type="button" class="btn" onClick={() => navigator.clipboard?.writeText(obsUrl)}>
          Copy OBS URL
        </button>
        <a class="btn" href={`/o/${meta.slug}/`} target="_blank" rel="noreferrer">
          Open
        </a>
        <button
          type="button"
          class="btn btn--active"
          disabled={dirty.length === 0 || save.pending}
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
                {f.path !== 'index.njk' && (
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
                key={`${meta.slug}/${current.path}`}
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
                  <img
                    src={`/o/${meta.slug}/${current.path}?v=${current.etag}`}
                    alt={current.path}
                  />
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
              {(['preview', 'fields', 'settings'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={panel === p}
                  class={`btn${panel === p ? ' btn--active' : ''}`}
                  onClick={() => setPanel(p)}
                >
                  {p === 'preview' ? 'Preview' : p === 'fields' ? 'Fields' : 'Settings'}
                </button>
              ))}
            </div>
            {err && (
              <button
                type="button"
                class="banner banner--bad editor__error"
                onClick={() => {
                  if (err.file && saved.has(err.file)) setActive(err.file);
                  if (err.line !== null)
                    setTimeout(() => editor.current?.jump(err.line!, err.column), 50);
                }}
              >
                Template error in {err.file ?? 'template'}
                {err.line !== null ? `:${err.line}:${err.column}` : ''} — {err.message}
              </button>
            )}
            <div class="editor__panel" hidden={panel !== 'preview'}>
              <PreviewPane
                url={preview.url}
                revision={preview.rev}
                width={meta.width}
                height={meta.height}
              />
            </div>
            {panel === 'fields' && (
              <div class="editor__panel">
                <FieldReference onInsert={(t) => editor.current?.insert(t)} />
              </div>
            )}
            {panel === 'settings' && (
              <div class="editor__panel editor__panel--scroll">
                <Settings
                  meta={meta}
                  onSaved={(m) => {
                    if (m.slug !== meta.slug) window.location.assign(`/overlays/${m.slug}`);
                    else setMeta(m);
                  }}
                  onDeleted={() => window.location.assign('/overlays')}
                />
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

const EditView = serverLoaders.default.View(
  () => {
    const data = serverLoaders.default.useData();
    if (!data.ready)
      return <p class="banner banner--idle">Overlay storage is loading (is PostgreSQL up?).</p>;
    if (!data.meta) {
      return (
        <p class="banner banner--warn">
          No such overlay. <a href="/overlays">Back to overlays</a>
        </p>
      );
    }
    return <Editor data={data} />;
  },
  { fallback: <p class="empty">Loading editor…</p> },
);

export default function OverlayEditPage() {
  return <EditView />;
}
