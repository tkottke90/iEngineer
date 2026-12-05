import { serverLoaders } from './list.server.js';

const ListView = serverLoaders.default.View(
  () => {
    const { ready, overlays } = serverLoaders.default.useData();
    return (
      <div class="overlays">
        <section class="card card--wide">
          <header class="card__header">
            <h2>Stream overlays</h2>
            <a href="/" class="note">
              ← Race control
            </a>
          </header>
          {!ready ? (
            <p class="banner banner--idle">Overlay storage is loading (is PostgreSQL up?).</p>
          ) : overlays.length === 0 ? (
            <p class="empty">No overlays yet.</p>
          ) : (
            <ul class="overlay-list">
              {overlays.map((o) => (
                <li key={o.slug}>
                  <a href={`/overlays/${o.slug}`}>{o.name}</a> <code>/o/{o.slug}/</code>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  },
  { fallback: <p class="empty">Loading…</p> },
);

export default function OverlaysPage() {
  return <ListView />;
}
