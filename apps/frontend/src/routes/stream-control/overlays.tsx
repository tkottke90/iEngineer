import type { OverlayListItem } from '@iracing-engineer/types';
import type { ThemeInput } from '@tkottke90/theme-hexagon-tactical';
import { batch, useComputed, useSignal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { attempt, OverlayList, shown } from '@/models/overlay-list.model';
import { getOverlay, setOverlayViewers } from '@/services/overlays.service';
import { copyText } from '@/utilities/clipboard';
import { freeCopySlug, overlayUrl, sizeLabel, updatedLabel } from './overlays.utils';
import { ConfirmDialog, DANGER_KEY } from '@/components/dialog';
import { BundleDialog, CardGrid, ListError, SharedBy, ShowFilter, emptyText, useShow } from './bundle-list';
import { ShareDialog } from './bundle-editor/share-dialog';
import { StreamControlLayout } from './stream-control';

// Stream Control → Overlays: the overlay cards and their dialogs (Docs/Specs/stream-control-overlay-list.md).

const editorPath = (slug: string) => `/stream-control/overlays/${slug}`;

type DialogState =
  | { kind: 'create' }
  // A viewer's copy opens in the editor; an owner's duplicate stays on the list.
  | { kind: 'duplicate'; overlay: OverlayListItem; thenOpen: boolean }
  | { kind: 'delete'; overlay: OverlayListItem }
  | { kind: 'share'; overlay: OverlayListItem }
  | null;

export function StreamOverlays() {
  const list = useMemo(() => new OverlayList(), []);
  const dialog = useSignal<DialogState>(null);
  const { route } = useLocation();
  const [show, setShow] = useShow();

  useEffect(() => {
    void list.load();
  }, [list]);

  const sorted = useComputed(() => [...list.items.value].sort((a, b) => a.name.localeCompare(b.name)));
  const visible = shown(sorted.value, show);
  const taken = useComputed(() => new Set(list.items.value.map((o) => o.slug)));
  const status = list.status.value;
  const open = dialog.value;
  const close = () => {
    dialog.value = null;
  };

  return (
    <StreamControlLayout page="overlays">
      <div class="flex flex-col gap-4">
        <ShowFilter value={show} onChange={setShow} />
        {status === 'error' && <ListError error={list.error.value} onRetry={() => void list.load()} />}
        {status === 'loading' && sorted.value.length === 0 ? (
          <p class="m-0 text-sm text-text-muted">Loading overlays…</p>
        ) : (
          <CardGrid label="Overlays" newLabel="New overlay" onNew={() => (dialog.value = { kind: 'create' })}>
            {visible.map((overlay) => (
              <OverlayCard
                key={overlay.slug}
                overlay={overlay}
                list={list}
                onDuplicate={() =>
                  (dialog.value = { kind: 'duplicate', overlay, thenOpen: overlay.access === 'viewer' })
                }
                onDelete={() => (dialog.value = { kind: 'delete', overlay })}
                onShare={() => (dialog.value = { kind: 'share', overlay })}
              />
            ))}
          </CardGrid>
        )}
        {status === 'ready' && visible.length === 0 && (
          <p class="m-0 text-sm text-text-muted">
            {emptyText(show, 'overlay', 'No overlays yet: create one, then add it to OBS as a browser source.')}
          </p>
        )}
      </div>

      {open?.kind === 'create' && (
        <BundleDialog
          noun="overlay"
          title="New overlay"
          submitLabel="Create"
          pendingLabel="Creating…"
          withSize
          onClose={close}
          onSubmit={async (v) => {
            const outcome = await list.create({ slug: v.slug, name: v.name, width: v.width, height: v.height });
            if (outcome.ok) route(editorPath(outcome.value.slug));
            return outcome;
          }}
        />
      )}
      {open?.kind === 'duplicate' && (
        <BundleDialog
          noun="overlay"
          title={open.thenOpen ? `Copy ${open.overlay.name}` : `Duplicate ${open.overlay.name}`}
          submitLabel={open.thenOpen ? 'Make a copy' : 'Duplicate'}
          pendingLabel="Copying…"
          initial={{ name: `${open.overlay.name} (copy)`, slug: freeCopySlug(open.overlay.slug, taken.peek()) }}
          onClose={close}
          onSubmit={async (v) => {
            const outcome = await list.duplicate(open.overlay.slug, { newSlug: v.slug, newName: v.name });
            if (outcome.ok && open.thenOpen) route(editorPath(outcome.value.slug));
            else if (outcome.ok) close();
            return outcome;
          }}
        />
      )}
      {open?.kind === 'share' && (
        <ShareDialog
          name={open.overlay.name}
          current={async () => (await getOverlay(open.overlay.slug)).meta.viewers ?? { users: [], groups: [] }}
          save={(viewers) => attempt(() => setOverlayViewers(open.overlay.slug, viewers))}
          onClose={close}
        />
      )}
      {open?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${open.overlay.name}`}
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          onClose={close}
          onConfirm={async () => {
            const outcome = await list.remove(open.overlay.slug);
            if (outcome.ok) close();
            return outcome;
          }}
        >
          Delete <strong>{open.overlay.name}</strong> and all its files? OBS sources using its URL will stop showing it.
        </ConfirmDialog>
      )}
    </StreamControlLayout>
  );
}

interface OverlayCardProps {
  overlay: OverlayListItem;
  list: OverlayList;
  /** Duplicate for the owner; Make a copy for a viewer. */
  onDuplicate: () => void;
  onDelete: () => void;
  onShare: () => void;
}

function OverlayCard({ overlay, list, onDuplicate, onDelete, onShare }: OverlayCardProps) {
  const owner = overlay.access === 'owner';
  const livePending = useSignal(false);
  const problem = useSignal<string | null>(null);
  const copied = useSignal(false);
  const liveInput = useRef<ThemeInput>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const url = overlayUrl(overlay.slug);
  const details = [sizeLabel(overlay.width, overlay.height), overlay.styleName ?? 'No style'];
  const files = `${overlay.files} ${overlay.files === 1 ? 'file' : 'files'}`;

  return (
    <li class="ht-plate flex flex-col gap-3" aria-label={overlay.name}>
      <div class="min-w-0">
        <a href={editorPath(overlay.slug)} class="block truncate font-semibold text-text hover:text-brand-500">
          {overlay.name}
        </a>
        <span class="block truncate text-xs text-text-muted">{overlay.slug}</span>
        {!owner && <SharedBy owner={overlay.owner} />}
      </div>
      <p class="m-0 text-sm text-text-muted">
        {details.join(' · ')}
        <br />
        {files} · updated {updatedLabel(overlay.updatedAt, Date.now())}
      </p>
      {owner && (
        <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
          <theme-input
            ref={liveInput}
            type="checkbox"
            checked={overlay.live}
            disabled={livePending.value}
            onChange={async (e) => {
              const on = e.currentTarget.checked;
              batch(() => {
                livePending.value = true;
                problem.value = null;
              });
              const outcome = await list.setLive(overlay.slug, on);
              batch(() => {
                livePending.value = false;
                if (!outcome.ok) problem.value = outcome.message;
              });
              // The element changed itself when clicked; the prop did not, so Preact would leave it showing the failed state.
              if (!outcome.ok && liveInput.current) liveInput.current.checked = !on;
            }}
          />
          Live
        </label>
      )}
      {problem.value && (
        <p role="alert" class="m-0 text-xs break-all text-danger-500">
          {problem}
        </p>
      )}
      <div class="mt-auto flex flex-wrap gap-2">
        <button
          type="button"
          class={KEY}
          onClick={async () => {
            const ok = await copyText(url);
            clearTimeout(copiedTimer.current);
            batch(() => {
              copied.value = ok;
              problem.value = ok ? null : `Copy failed. The URL is ${url}`;
            });
            if (ok) {
              copiedTimer.current = setTimeout(() => {
                copied.value = false;
              }, 2_000);
            }
          }}
        >
          {copied.value ? 'Copied' : 'Copy URL'}
        </button>
        <button type="button" class={KEY} onClick={onDuplicate}>
          {owner ? 'Duplicate' : 'Make a copy'}
        </button>
        {owner && (
          <>
            <button type="button" class={KEY} onClick={onShare}>
              Share
            </button>
            <button type="button" class={DANGER_KEY} onClick={onDelete}>
              Delete
            </button>
          </>
        )}
      </div>
    </li>
  );
}
