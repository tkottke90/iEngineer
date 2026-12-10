import { useAction } from 'hono-preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import type {
  EditorData,
  EditorFile,
  PreviewResult,
  StyleOption,
} from '../../overlays/editor-api.js';
import type { OverlayMeta } from '../../overlays/store.js';
import { serverActions, serverLoaders } from './edit.server.js';
import { FieldReference } from '../../overlays/ui/field-reference.js';
import { MetricsPanel } from '../../overlays/ui/metrics-panel.js';
import { FileEditor, type FileEditorActions } from '../../overlays/ui/file-editor.js';
import { unwrap } from '../../overlays/ui/unwrap.js';

function Settings({
  meta,
  styles,
  onSaved,
  onDeleted,
}: {
  meta: OverlayMeta;
  styles: StyleOption[];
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
    styleSlug: meta.styleSlug ?? '',
  });
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  const set = (k: keyof typeof form) => (e: Event) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    setForm({
      ...form,
      [k]: t instanceof HTMLInputElement && t.type === 'checkbox' ? t.checked : t.value,
    });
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
              styleSlug: form.styleSlug || null,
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
      <label>
        Style{' '}
        <select value={form.styleSlug} onChange={set('styleSlug')}>
          <option value="">None</option>
          {styles.map((st) => (
            <option key={st.slug} value={st.slug}>
              {st.name}
            </option>
          ))}
        </select>
      </label>
      <p class="note">
        {meta.styleSlug ? (
          <a href={`/styles/${meta.styleSlug}`}>Edit the attached style</a>
        ) : (
          'A shared style is linked before this overlay’s own CSS.'
        )}{' '}
        <a href="/styles">Manage styles</a>
      </p>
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
  const save = useAction(serverActions.saveFile);
  const rename = useAction(serverActions.renameFile);
  const del = useAction(serverActions.deleteFile);
  const list = useAction(serverActions.listFiles);
  const preview = useAction(serverActions.preview);
  // The editor keeps `actions` across renders; read the latest handles through a ref.
  const h = useRef({ save, rename, del, list, preview });
  h.current = { save, rename, del, list, preview };
  const slug = meta.slug;
  const actions = useMemo<FileEditorActions>(
    () => ({
      save: async (p) => unwrap<EditorFile>(await h.current.save.mutate({ slug, ...p })),
      list: async () => unwrap<EditorFile[]>(await h.current.list.mutate({ slug })),
      rename: async (from, to) =>
        unwrap<EditorFile[]>(await h.current.rename.mutate({ slug, from, to })),
      remove: async (path) => unwrap<EditorFile[]>(await h.current.del.mutate({ slug, path })),
      preview: async (buffers, previewId) =>
        unwrap<PreviewResult>(await h.current.preview.mutate({ slug, buffers, previewId })),
    }),
    [slug],
  );
  const obsUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/o/${slug}/` : `/o/${slug}/`;

  return (
    <FileEditor
      title={meta.name}
      back={{ href: '/overlays', label: 'Overlays' }}
      header={
        <>
          <code class="editor__url">{obsUrl}</code>
          <button type="button" class="btn" onClick={() => navigator.clipboard?.writeText(obsUrl)}>
            Copy OBS URL
          </button>
          <a class="btn" href={`/o/${slug}/`} target="_blank" rel="noreferrer">
            Open
          </a>
        </>
      }
      entry="index.njk"
      files={data.files}
      actions={actions}
      uploadUrl={`/api/overlays/${slug}/files`}
      fileUrl={(path, etag) => `/o/${slug}/${path}?v=${etag}`}
      newFileHint="New file path (e.g. style.css, parts/name.njk, logo.svg):"
      previewSize={{ width: meta.width, height: meta.height }}
      previewDeps={[meta.styleSlug]}
      panels={[
        {
          id: 'fields',
          label: 'Fields',
          render: ({ insert }) => <FieldReference onInsert={insert} />,
        },
        {
          id: 'metrics',
          label: 'Metrics',
          scroll: true,
          render: ({ insert }) => <MetricsPanel onInsert={insert} />,
        },
        {
          id: 'settings',
          label: 'Settings',
          scroll: true,
          render: () => (
            <Settings
              meta={meta}
              styles={data.styles}
              onSaved={(m) => {
                if (m.slug !== meta.slug) window.location.assign(`/overlays/${m.slug}`);
                else setMeta(m);
              }}
              onDeleted={() => window.location.assign('/overlays')}
            />
          ),
        },
      ]}
    />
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
