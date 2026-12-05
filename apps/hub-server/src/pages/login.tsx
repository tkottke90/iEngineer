import { useAction } from 'hono-preact';
import { useState } from 'preact/hooks';
import { serverActions, serverLoaders } from './login.server.js';
import { EDITOR_HINT_KEY, safeNext } from '../auth/hint.js';

function nextPath(): string {
  if (typeof window === 'undefined') return '/overlays';
  return safeNext(new URLSearchParams(window.location.search).get('next'));
}

function setHint(on: boolean) {
  try {
    if (on) window.localStorage.setItem(EDITOR_HINT_KEY, '1');
    else window.localStorage.removeItem(EDITOR_HINT_KEY);
  } catch {
    // Storage blocked: the server guard still decides.
  }
}

function LoginForm({ enabled, authed }: { enabled: boolean; authed: boolean }) {
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const login = useAction(serverActions.login);
  const logout = useAction(serverActions.logout);

  if (!enabled) {
    return (
      <p class="banner banner--idle">
        The overlay editor is disabled. Set <code>HUB_SECRET</code> in the hub&apos;s environment
        (anything other than <code>change-me</code>) and restart the hub to enable it.
      </p>
    );
  }

  if (authed) {
    return (
      <div class="login__actions">
        <p>You are signed in to the editor.</p>
        <a class="btn" href={nextPath()}>
          Continue
        </a>
        <button
          type="button"
          class="btn"
          onClick={async () => {
            await logout.mutate(undefined);
            setHint(false);
            window.location.reload();
          }}
        >
          Sign out
        </button>
      </div>
    );
  }

  return (
    <form
      class="login__form"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await login.mutate({ secret });
        const data = r.ok
          ? (r.data as { ok: boolean; error: string | null } | undefined)
          : undefined;
        if (data?.ok) {
          setHint(true);
          window.location.assign(nextPath());
        } else {
          setError(data?.error ?? (r.ok ? 'Sign-in failed' : r.error.message));
        }
      }}
    >
      <label class="login__field">
        Hub secret
        <input
          type="password"
          autoComplete="current-password"
          value={secret}
          onInput={(e) => setSecret((e.target as HTMLInputElement).value)}
          required
        />
      </label>
      <button type="submit" class="btn btn--active" disabled={login.pending || !secret}>
        {login.pending ? 'Signing in…' : 'Sign in'}
      </button>
      {error && (
        <p class="tone--bad" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

const LoginView = serverLoaders.default.View(
  () => {
    const state = serverLoaders.default.useData();
    return (
      <div class="login">
        <section class="card">
          <header class="card__header">
            <h2>Overlay editor</h2>
            <a href="/" class="note">
              ← Race control
            </a>
          </header>
          <LoginForm enabled={state.enabled} authed={state.authed} />
        </section>
      </div>
    );
  },
  { fallback: <p class="empty">Loading…</p> },
);

export default function LoginPage() {
  return <LoginView />;
}
