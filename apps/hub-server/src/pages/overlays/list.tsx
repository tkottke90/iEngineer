import { useAction } from 'hono-preact';
import { useState } from 'preact/hooks';
import type { EditorResult } from '../../overlays/editor-api.js';
import type { OverlayMeta } from '../../overlays/store.js';
import { serverActions, serverLoaders, type OverlayListItem } from './list.server.js';

/** "Driver Tag 2" → "driver-tag-2". */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

function unwrap<T>(r: { ok: true; data: unknown } | { ok: false; error: Error }): EditorResult<T> {
  if (!r.ok) return { ok: false, code: 'request', error: r.error.message };
  return (
    (r.data as EditorResult<T> | undefined) ?? {
      ok: false,
      code: 'request',
      error: 'Empty response',
    }
  );
}

function CreateForm({ onError }: { onError: (e: string) => void }) {
  const create = useAction(serverActions.createOverlay);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [size, setSize] = useState({ width: '', height: '' });

  return (
    <form
      class="overlay-create"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = unwrap<OverlayMeta>(
          await create.mutate({
            name,
            slug,
            width: size.width ? Number(size.width) : null,
            height: size.height ? Number(size.height) : null,
          }),
        );
        if (r.ok) window.location.assign(`/overlays/${r.data.slug}`);
        else onError(r.error);
      }}
    >
      <label>
        Name
        <input
          value={name}
          required
          placeholder="Driver tag"
          onInput={(e) => {
            const v = (e.target as HTMLInputElement).value;
            setName(v);
            if (!slugEdited) setSlug(slugify(v));
          }}
        />
      </label>
      <label>
        Slug
        <input
          value={slug}
          required
          pattern="[a-z0-9][a-z0-9\-]{0,62}"
          title="Lowercase letters, digits and hyphens"
          onInput={(e) => {
            setSlugEdited(true);
            setSlug((e.target as HTMLInputElement).value);
          }}
        />
      </label>
      <label>
        Width
        <input
          type="number"
          min={1}
          placeholder="1920"
          value={size.width}
          onInput={(e) => setSize({ ...size, width: (e.target as HTMLInputElement).value })}
        />
      </label>
      <label>
        Height
        <input
          type="number"
          min={1}
          placeholder="1080"
          value={size.height}
          onInput={(e) => setSize({ ...size, height: (e.target as HTMLInputElement).value })}
        />
      </label>
      <button class="btn btn--active" type="submit" disabled={create.pending || !name || !slug}>
        Create overlay
      </button>
    </form>
  );
}

function Row({ o, onError }: { o: OverlayListItem; onError: (e: string) => void }) {
  const duplicate = useAction(serverActions.duplicateOverlay);
  const remove = useAction(serverActions.deleteOverlay);
  const url =
    typeof window !== 'undefined' ? `${window.location.origin}/o/${o.slug}/` : `/o/${o.slug}/`;
  return (
    <tr>
      <td>
        <a href={`/overlays/${o.slug}`}>
          <strong>{o.name}</strong>
        </a>
        <div class="note">
          {o.files} file{o.files === 1 ? '' : 's'}
          {o.live ? ` · live (${o.pollMs} ms)` : ' · static'}
        </div>
      </td>
      <td>
        <code>/o/{o.slug}/</code>
      </td>
      <td>
        {o.styleSlug ? <a href={`/styles/${o.styleSlug}`}>{o.styleName ?? o.styleSlug}</a> : '—'}
      </td>
      <td>{o.width && o.height ? `${o.width} × ${o.height}` : '—'}</td>
      <td>{new Date(o.updatedAt).toLocaleString()}</td>
      <td class="overlay-actions">
        <a class="btn" href={`/overlays/${o.slug}`}>
          Edit
        </a>
        <button type="button" class="btn" onClick={() => navigator.clipboard?.writeText(url)}>
          Copy URL
        </button>
        <button
          type="button"
          class="btn"
          onClick={async () => {
            const newSlug = window.prompt('Slug for the copy:', `${o.slug}-copy`);
            if (!newSlug) return;
            const r = unwrap<OverlayMeta>(
              await duplicate.mutate({ slug: o.slug, newSlug, newName: `${o.name} (copy)` }),
            );
            if (r.ok) window.location.assign(`/overlays/${r.data.slug}`);
            else onError(r.error);
          }}
        >
          Duplicate
        </button>
        <button
          type="button"
          class="btn btn--danger"
          onClick={async () => {
            if (!window.confirm(`Delete overlay "${o.name}" and all its files?`)) return;
            const r = unwrap<true>(await remove.mutate({ slug: o.slug }));
            if (r.ok) window.location.reload();
            else onError(r.error);
          }}
        >
          Delete
        </button>
      </td>
    </tr>
  );
}

const ListView = serverLoaders.default.View(
  () => {
    const { ready, overlays } = serverLoaders.default.useData();
    const [error, setError] = useState<string | null>(null);
    return (
      <div class="overlays">
        <header class="topbar">
          <div class="topbar__brand">
            <img src="/assets/logo.svg" alt="" width={28} height={28} />
            <span>Stream overlays</span>
          </div>
          <nav class="topbar__status">
            <a href="/styles" class="note">
              Shared styles
            </a>
            <a href="/" class="note">
              ← Race control
            </a>
          </nav>
        </header>
        {error && (
          <p class="banner banner--bad" role="alert">
            {error}
          </p>
        )}
        {!ready ? (
          <p class="banner banner--idle">Overlay storage is loading (is PostgreSQL up?).</p>
        ) : (
          <>
            <section class="card card--wide">
              <header class="card__header">
                <h2>New overlay</h2>
              </header>
              <CreateForm onError={setError} />
            </section>
            <section class="card card--wide">
              <header class="card__header">
                <h2>Overlays</h2>
                <span class="note">Add the URL to OBS as a Browser source.</span>
              </header>
              {overlays.length === 0 ? (
                <p class="empty">No overlays yet.</p>
              ) : (
                <div class="table-wrap">
                  <table class="laps overlay-table">
                    <thead>
                      <tr>
                        <th scope="col">Overlay</th>
                        <th scope="col">URL</th>
                        <th scope="col">Style</th>
                        <th scope="col">Size</th>
                        <th scope="col">Updated</th>
                        <th scope="col">
                          <span class="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {overlays.map((o) => (
                        <Row key={o.slug} o={o} onError={setError} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    );
  },
  { fallback: <p class="empty">Loading…</p> },
);

export default function OverlaysPage() {
  return <ListView />;
}
