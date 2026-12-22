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
  { kind: 'exe', label: 'Executable (.exe)' },
  { kind: 'msi', label: 'Installer (.msi)' },
];

// Equal width, side by side from sm up (stacked on a phone): the label on the left, the size on the right.
const DOWNLOAD =
  'ht-navkey flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3 text-sm no-underline disabled:cursor-not-allowed disabled:opacity-50';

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
      <section aria-labelledby="get-client-title" class="ht-plate mx-auto w-full max-w-xl">
        <h1 id="get-client-title" class="ht-plate-title">
          Get the client
        </h1>
        <p class="mt-3 mb-0 text-text-muted">
          The iEngineer client runs on the PC you race on, next to iRacing. While you drive, it
          sends your car's telemetry to this server, so your team can follow your laps, fuel and pit
          stops live in Race Control, and your stream overlays stay up to date. If you allow it in
          the client's settings, Race Control can also switch iRacing's camera on that PC, for a
          broadcast or a stream; by default it never moves your view while you're in the car.
          Install it, sign in, and your sessions show up here on their own.
        </p>
        <div class="mt-4">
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
      <h2 class="m-0 text-sm font-bold">Windows</h2>
      <ul class="mt-3 grid gap-3 sm:grid-cols-2" aria-label="Windows installers">
        {KINDS.map(({ kind, label }) => {
          const file = files.find((f) => f.kind === kind);
          return (
            <li key={kind}>
              {file ? (
                <a href={downloadUrl(kind)} download class={DOWNLOAD}>
                  <span>{label}</span>
                  <span class="font-normal">{formatSize(file.size)}</span>
                </a>
              ) : (
                <button type="button" disabled class={DOWNLOAD}>
                  <span>{label}</span>
                  <span class="font-normal">Not yet available</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
