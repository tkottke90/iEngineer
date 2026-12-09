import { useAction } from 'hono-preact';
import { useState } from 'preact/hooks';
import type { StyleMeta } from '../../overlays/store.js';
import { unwrap } from '../../overlays/ui/unwrap.js';
import { slugify } from '../overlays/list.js';
import { serverActions, serverLoaders, type StyleListItem } from './list.server.js';

function CreateForm({ onError }: { onError: (e: string) => void }) {
  const create = useAction(serverActions.createStyle);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);

  return (
    <form
      class="overlay-create"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = unwrap<StyleMeta>(await create.mutate({ name, slug }));
        if (r.ok) window.location.assign(`/styles/${r.data.slug}`);
        else onError(r.error);
      }}
    >
      <label>
        Name
        <input
          value={name}
          required
          placeholder="Team colours"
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
      <button class="btn btn--active" type="submit" disabled={create.pending || !name || !slug}>
        Create style
      </button>
    </form>
  );
}

function Row({ s, onError }: { s: StyleListItem; onError: (e: string) => void }) {
  const duplicate = useAction(serverActions.duplicateStyle);
  const remove = useAction(serverActions.deleteStyle);
  return (
    <tr>
      <td>
        <a href={`/styles/${s.slug}`}>
          <strong>{s.name}</strong>
        </a>
        <div class="note">
          {s.files} file{s.files === 1 ? '' : 's'} · {(s.bytes / 1024).toFixed(1)} KB
        </div>
      </td>
      <td>
        {s.usedBy.length === 0
          ? '—'
          : s.usedBy.map((o, i) => (
              <span key={o.slug}>
                {i > 0 && ', '}
                <a href={`/overlays/${o.slug}`}>{o.name}</a>
              </span>
            ))}
      </td>
      <td>{new Date(s.updatedAt).toLocaleString()}</td>
      <td class="overlay-actions">
        <a class="btn" href={`/styles/${s.slug}`}>
          Edit
        </a>
        <button
          type="button"
          class="btn"
          onClick={async () => {
            const newSlug = window.prompt('Slug for the copy:', `${s.slug}-copy`);
            if (!newSlug) return;
            const r = unwrap<StyleMeta>(
              await duplicate.mutate({ slug: s.slug, newSlug, newName: `${s.name} (copy)` }),
            );
            if (r.ok) window.location.assign(`/styles/${r.data.slug}`);
            else onError(r.error);
          }}
        >
          Duplicate
        </button>
        <button
          type="button"
          class="btn btn--danger"
          onClick={async () => {
            if (!window.confirm(`Delete style "${s.name}" and all its files?`)) return;
            const r = unwrap<true>(await remove.mutate({ slug: s.slug }));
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
    const { ready, styles } = serverLoaders.default.useData();
    const [error, setError] = useState<string | null>(null);
    return (
      <div class="overlays">
        <header class="topbar">
          <div class="topbar__brand">
            <img src="/assets/logo.svg" alt="" width={28} height={28} />
            <span>Shared styles</span>
          </div>
          <a href="/overlays" class="note">
            ← Overlays
          </a>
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
                <h2>New style</h2>
              </header>
              <CreateForm onError={setError} />
            </section>
            <section class="card card--wide">
              <header class="card__header">
                <h2>Styles</h2>
                <span class="note">
                  CSS, fonts and images shared by overlays. Attach one in an overlay’s Settings.
                </span>
              </header>
              {styles.length === 0 ? (
                <p class="empty">No styles yet.</p>
              ) : (
                <div class="table-wrap">
                  <table class="laps overlay-table">
                    <thead>
                      <tr>
                        <th scope="col">Style</th>
                        <th scope="col">Used by</th>
                        <th scope="col">Updated</th>
                        <th scope="col">
                          <span class="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {styles.map((s) => (
                        <Row key={s.slug} s={s} onError={setError} />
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

export default function StylesPage() {
  return <ListView />;
}
