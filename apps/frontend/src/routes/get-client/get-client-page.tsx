import type { ClientDownloadKind, ClientDownloads } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { AppLayout } from '@/components/layout/app-layout';
import { downloadUrl, fetchClientDownloads } from '@/services/downloads.service';

type State =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: ClientDownloads };

const KINDS: readonly { kind: ClientDownloadKind; label: string }[] = [
  { kind: 'exe', label: 'Setup (.exe)' },
  { kind: 'msi', label: 'MSI package (.msi)' },
];

const DOWNLOAD =
  'ht-navkey flex min-w-60 cursor-pointer flex-col items-start gap-1 px-4 py-3 text-left no-underline disabled:cursor-not-allowed disabled:opacity-50';

/** Decimal megabytes, one place: what the browser's download list shows. */
export function formatSize(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** `/get-client` (Docs/Specs/client-download.md §4): the server's version of the Windows installers. */
export function GetClientPage() {
  const state = useSignal<State>({ status: 'loading' });

  const load = () => {
    state.value = { status: 'loading' };
    fetchClientDownloads().then(
      (data) => (state.value = { status: 'ready', data }),
      () => (state.value = { status: 'error' }),
    );
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps -- once on mount; state is a stable signal

  return (
    <AppLayout>
      <section aria-labelledby="get-client-title" class="ht-plate max-w-xl">
        <h1 id="get-client-title" class="ht-plate-title">
          Get the client
        </h1>
        <div class="mt-3">
          <Body state={state.value} onRetry={load} />
        </div>
      </section>
    </AppLayout>
  );
}

function Body({ state, onRetry }: { state: State; onRetry: () => void }) {
  if (state.status === 'loading') return <p class="m-0 text-sm text-text-muted">Loading…</p>;
  if (state.status === 'error') {
    return (
      <div class="flex flex-col items-start gap-2">
        <p role="alert" class="m-0 text-sm text-danger-500">
          Couldn't reach GitHub to find the installers.
        </p>
        <button type="button" class={KEY} onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }

  const { version, files } = state.data;
  if (files.length === 0) {
    return (
      <p class="m-0 text-sm text-text-muted">
        Version {version} has no installers yet. Try again in a few minutes.
      </p>
    );
  }
  return (
    <>
      <p class="m-0 text-text-muted">The Windows app for this server, version {version}.</p>
      <ul class="mt-4 flex flex-wrap gap-4" aria-label="Installers">
        {KINDS.map(({ kind, label }) => {
          const file = files.find((f) => f.kind === kind);
          return (
            <li key={kind}>
              {file ? (
                <a href={downloadUrl(kind)} download class={DOWNLOAD}>
                  <span class="text-sm">{label}</span>
                  <span class="text-xs font-normal normal-case">
                    {file.name} · {formatSize(file.size)}
                  </span>
                </a>
              ) : (
                <button type="button" disabled class={DOWNLOAD}>
                  <span class="text-sm">{label}</span>
                  <span class="text-xs font-normal normal-case">Not in this release yet.</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
