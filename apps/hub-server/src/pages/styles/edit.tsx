import { useAction } from 'hono-preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import type {
  EditorFile,
  PreviewResult,
  PreviewTarget,
  StyleEditorData,
} from '../../overlays/editor-api.js';
import type { StyleMeta } from '../../overlays/store.js';
import { FileEditor, type FileEditorActions } from '../../overlays/ui/file-editor.js';
import { unwrap } from '../../overlays/ui/unwrap.js';
import { serverActions, serverLoaders } from './edit.server.js';

function Settings({
  meta,
  usedBy,
  onSaved,
  onDeleted,
}: {
  meta: StyleMeta;
  usedBy: PreviewTarget[];
  onSaved: (m: StyleMeta) => void;
  onDeleted: () => void;
}) {
  const update = useAction(serverActions.updateStyle);
  const remove = useAction(serverActions.deleteStyle);
  const [form, setForm] = useState({ name: meta.name, slug: meta.slug });
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const set = (k: keyof typeof form) => (e: Event) =>
    setForm({ ...form, [k]: (e.target as HTMLInputElement).value });

  return (
    <form
      class="settings"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = unwrap<StyleMeta>(await update.mutate({ slug: meta.slug, patch: form }));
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
        <p class="tone--warn">
          The style files move to /o/_styles/{form.slug}/. Attached overlays follow automatically.
        </p>
      )}
      <div>
        <strong>Used by</strong>
        {usedBy.length === 0 ? (
          <p class="note">No overlays. Attach this style in an overlay’s Settings.</p>
        ) : (
          <ul>
            {usedBy.map((o) => (
              <li key={o.slug}>
                <a href={`/overlays/${o.slug}`}>{o.name}</a>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div class="settings__row">
        <button class="btn btn--active" type="submit" disabled={update.pending}>
          Save settings
        </button>
        <button
          class="btn btn--danger"
          type="button"
          onClick={async () => {
            if (!window.confirm(`Delete style "${meta.name}" and all its files?`)) return;
            const r = unwrap<true>(await remove.mutate({ slug: meta.slug }));
            if (r.ok) onDeleted();
            else setMsg({ tone: 'bad', text: r.error });
          }}
        >
          Delete style
        </button>
      </div>
      {msg && <p class={`tone--${msg.tone}`}>{msg.text}</p>}
    </form>
  );
}

function Editor({ data }: { data: StyleEditorData }) {
  const [meta, setMeta] = useState(data.meta!);
  const [target, setTarget] = useState<string | null>(data.overlays[0]?.slug ?? null);
  const save = useAction(serverActions.saveFile);
  const rename = useAction(serverActions.renameFile);
  const del = useAction(serverActions.deleteFile);
  const list = useAction(serverActions.listFiles);
  const preview = useAction(serverActions.previewStyle);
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
        unwrap<PreviewResult>(
          await h.current.preview.mutate({
            style: slug,
            overlay: target ?? '',
            buffers,
            previewId,
          }),
        ),
    }),
    [slug, target],
  );
  const chosen = data.overlays.find((o) => o.slug === target);
  const usedBy = data.overlays.filter((o) => o.attached);
  const cssUrl = `/o/_styles/${slug}/style.css`;

  return (
    <FileEditor
      title={meta.name}
      back={{ href: '/styles', label: 'Styles' }}
      header={
        <>
          <code class="editor__url">{cssUrl}</code>
          <a class="btn" href={cssUrl} target="_blank" rel="noreferrer">
            Open
          </a>
        </>
      }
      entry="style.css"
      files={data.files}
      actions={actions}
      uploadUrl={`/api/styles/${slug}/files`}
      fileUrl={(path, etag) => `/o/_styles/${slug}/${path}?v=${etag}`}
      newFileHint="New file path (e.g. parts/tags.css, logo.svg). Upload fonts and images:"
      previewSize={{ width: chosen?.width ?? null, height: chosen?.height ?? null }}
      previewDeps={[target]}
      previewHeader={
        data.overlays.length > 0 && (
          <label class="note">
            Preview with{' '}
            <select
              value={target ?? ''}
              onChange={(e) => setTarget((e.target as HTMLSelectElement).value)}
            >
              {data.overlays.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.name}
                  {o.attached ? '' : ' (not attached)'}
                </option>
              ))}
            </select>
          </label>
        )
      }
      previewEmpty={
        target === null ? (
          <p class="empty">
            No overlays to preview with. <a href="/overlays">Create an overlay</a> first.
          </p>
        ) : undefined
      }
      panels={[
        {
          id: 'settings',
          label: 'Settings',
          scroll: true,
          render: () => (
            <Settings
              meta={meta}
              usedBy={usedBy}
              onSaved={(m) => {
                if (m.slug !== meta.slug) window.location.assign(`/styles/${m.slug}`);
                else setMeta(m);
              }}
              onDeleted={() => window.location.assign('/styles')}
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
          No such style. <a href="/styles">Back to styles</a>
        </p>
      );
    }
    return <Editor data={data} />;
  },
  { fallback: <p class="empty">Loading editor…</p> },
);

export default function StyleEditPage() {
  return <EditView />;
}
