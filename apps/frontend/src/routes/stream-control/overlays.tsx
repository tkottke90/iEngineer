import type { OverlayListItem } from '@iracing-engineer/types';
import type { ThemeInput } from '@tkottke90/theme-hexagon-tactical';
import { batch, useComputed, useSignal } from '@preact/signals';
import { Plus } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { KEY, INPUT } from '@/components/camera/camera-controls';
import { OverlayList, type Outcome } from '@/models/overlay-list.model';
import { listOverlays } from '@/services/overlays.service';
import { copyText } from '@/utilities/clipboard';
import { cn } from '@/utilities/cn';
import {
  freeCopySlug,
  MAX_HEIGHT,
  MAX_WIDTH,
  sizeLabel,
  SLUG_RE,
  slugFromName,
  updatedLabel,
} from './overlays.utils';
import { StreamControlLayout } from './stream-control';

// Stream Control → Overlays: the overlay cards and their dialogs (Docs/Specs/stream-control-overlay-list.md).

const editorPath = (slug: string) => `/stream-control/overlays/${slug}`;
const overlayUrl = (slug: string) => `${location.origin}/o/${slug}/`;
const DANGER_KEY = cn(KEY, 'text-danger-500');

type DialogState =
  | { kind: 'create' }
  | { kind: 'duplicate'; overlay: OverlayListItem }
  | { kind: 'delete'; overlay: OverlayListItem }
  | null;

export function StreamOverlays() {
  const list = useMemo(() => new OverlayList(), []);
  const dialog = useSignal<DialogState>(null);
  const { route } = useLocation();

  useEffect(() => {
    void list.load();
  }, [list]);

  const sorted = useComputed(() => [...list.items.value].sort((a, b) => a.name.localeCompare(b.name)));
  const taken = useComputed(() => new Set(list.items.value.map((o) => o.slug)));
  const status = list.status.value;
  const open = dialog.value;
  const close = () => {
    dialog.value = null;
  };

  return (
    <StreamControlLayout page="overlays">
      <div class="flex flex-col gap-4">
        {status === 'error' && (
          <p role="alert" class="m-0 flex items-center gap-3 text-sm text-danger-500">
            {list.error}
            <button type="button" class={KEY} onClick={() => void list.load()}>
              Retry
            </button>
          </p>
        )}
        {status === 'loading' && sorted.value.length === 0 ? (
          <p class="m-0 text-sm text-text-muted">Loading overlays…</p>
        ) : (
          <ul aria-label="Overlays" class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
            <li>
              <button
                type="button"
                class="flex h-full min-h-40 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-theme border-2 border-dashed border-border text-text-muted hover:border-brand-500 hover:text-text"
                onClick={() => (dialog.value = { kind: 'create' })}
              >
                <Plus size={24} aria-hidden="true" />
                New overlay
              </button>
            </li>
            {sorted.value.map((overlay) => (
              <OverlayCard
                key={overlay.slug}
                overlay={overlay}
                list={list}
                onDuplicate={() => (dialog.value = { kind: 'duplicate', overlay })}
                onDelete={() => (dialog.value = { kind: 'delete', overlay })}
              />
            ))}
          </ul>
        )}
        {status === 'ready' && sorted.value.length === 0 && (
          <p class="m-0 text-sm text-text-muted">No overlays yet: create one, then add it to OBS as a browser source.</p>
        )}
      </div>

      {open?.kind === 'create' && (
        <OverlayDialog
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
        <OverlayDialog
          title={`Duplicate ${open.overlay.name}`}
          submitLabel="Duplicate"
          pendingLabel="Duplicating…"
          initial={{ name: `${open.overlay.name} (copy)`, slug: freeCopySlug(open.overlay.slug, taken.peek()) }}
          onClose={close}
          onSubmit={async (v) => {
            const outcome = await list.duplicate(open.overlay.slug, { newSlug: v.slug, newName: v.name });
            if (outcome.ok) close();
            return outcome;
          }}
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
  onDuplicate: () => void;
  onDelete: () => void;
}

function OverlayCard({ overlay, list, onDuplicate, onDelete }: OverlayCardProps) {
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
      </div>
      <p class="m-0 text-sm text-text-muted">
        {details.join(' · ')}
        <br />
        {files} · updated {updatedLabel(overlay.updatedAt, Date.now())}
      </p>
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
          Duplicate
        </button>
        <button type="button" class={DANGER_KEY} onClick={onDelete}>
          Delete
        </button>
      </div>
    </li>
  );
}

/** A modal dialog: opened with showModal(), so the browser traps focus, closes on Esc and dims the page. */
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  // The latest onClose: callers pass a new function each render, and reopening the dialog on each would lose focus.
  const closed = useRef(onClose);
  closed.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    const onClosed = () => closed.current();
    dialog.showModal();
    dialog.addEventListener('close', onClosed);
    return () => {
      dialog.removeEventListener('close', onClosed);
      if (dialog.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      class="ht-plate m-auto w-[min(28rem,calc(100%-2rem))] border-0 bg-transparent text-text backdrop:bg-void/70"
    >
      <h2 class="ht-plate-title">{title}</h2>
      {children}
    </dialog>
  );
}

interface DialogValues {
  name: string;
  slug: string;
  width: number | null;
  height: number | null;
}

interface OverlayDialogProps {
  title: string;
  submitLabel: string;
  pendingLabel: string;
  initial?: { name: string; slug: string };
  /** New overlays take a size; a copy keeps the original's. */
  withSize?: boolean;
  onSubmit: (values: DialogValues) => Promise<Outcome<unknown>>;
  onClose: () => void;
}

/** Name, slug (filled from the name until edited) and optional size, for a new overlay or a copy. */
function OverlayDialog({ title, submitLabel, pendingLabel, initial, withSize, onSubmit, onClose }: OverlayDialogProps) {
  const name = useSignal(initial?.name ?? '');
  const slug = useSignal(initial?.slug ?? '');
  const slugEdited = useSignal(initial !== undefined);
  const width = useSignal('');
  const height = useSignal('');
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);

  const validate = (): string | DialogValues => {
    if (!name.value.trim()) return 'Give the overlay a name';
    if (!SLUG_RE.test(slug.value)) return 'Slug: lowercase letters, digits and -, not starting with -';
    const size = (text: string, max: number, label: string): number | null | string => {
      if (!text.trim()) return null;
      const n = Number(text);
      return Number.isInteger(n) && n >= 1 && n <= max ? n : `${label}: a whole number from 1 to ${max}`;
    };
    const w = withSize ? size(width.value, MAX_WIDTH, 'Width') : null;
    if (typeof w === 'string') return w;
    const h = withSize ? size(height.value, MAX_HEIGHT, 'Height') : null;
    if (typeof h === 'string') return h;
    return { name: name.value.trim(), slug: slug.value, width: w, height: h };
  };

  return (
    <Modal title={title} onClose={onClose}>
      <form
        class="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const values = validate();
          if (typeof values === 'string') {
            error.value = values;
            return;
          }
          batch(() => {
            pending.value = true;
            error.value = null;
          });
          const outcome = await onSubmit(values);
          batch(() => {
            pending.value = false;
            if (!outcome.ok) error.value = outcome.message;
          });
        }}
      >
        <Field label="Name">
          <input
            name="name"
            class={INPUT}
            value={name}
            required
            onInput={(e) => {
              const text = e.currentTarget.value;
              batch(() => {
                name.value = text;
                if (!slugEdited.value) slug.value = slugFromName(text);
              });
            }}
          />
        </Field>
        <Field label="Slug">
          <input
            name="slug"
            class={INPUT}
            value={slug}
            spellcheck={false}
            onInput={(e) => {
              const text = e.currentTarget.value;
              batch(() => {
                slug.value = text;
                slugEdited.value = true;
              });
            }}
          />
        </Field>
        {withSize && (
          <div class="grid grid-cols-2 gap-3">
            <Field label="Width">
              <input name="width" class={INPUT} inputMode="numeric" placeholder="Any" value={width} onInput={(e) => (width.value = e.currentTarget.value)} />
            </Field>
            <Field label="Height">
              <input name="height" class={INPUT} inputMode="numeric" placeholder="Any" value={height} onInput={(e) => (height.value = e.currentTarget.value)} />
            </Field>
          </div>
        )}
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error}
          </p>
        )}
        <div class="flex justify-end gap-2">
          <button type="button" class={KEY} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" class={KEY} disabled={pending.value}>
            {pending.value ? pendingLabel : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="flex flex-col gap-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
      {label}
      {children}
    </label>
  );
}

interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  pendingLabel: string;
  onConfirm: () => Promise<Outcome<unknown>>;
  onClose: () => void;
  children: ComponentChildren;
}

/** A yes/no question with Cancel focused: the action cannot be undone. */
function ConfirmDialog({ title, confirmLabel, pendingLabel, onConfirm, onClose, children }: ConfirmDialogProps) {
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <p class="mt-0 text-sm">{children}</p>
      {error.value && (
        <p role="alert" class="m-0 mb-3 text-sm text-danger-500">
          {error}
        </p>
      )}
      <div class="flex justify-end gap-2">
        <button type="button" class={KEY} autofocus onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          class={DANGER_KEY}
          disabled={pending.value}
          onClick={async () => {
            batch(() => {
              pending.value = true;
              error.value = null;
            });
            const outcome = await onConfirm();
            batch(() => {
              pending.value = false;
              if (!outcome.ok) error.value = outcome.message;
            });
          }}
        >
          {pending.value ? pendingLabel : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/** `/stream-control/overlays/:slug` until the editor is built (the third Stream Control project). */
export function OverlayHolding() {
  const { params } = useRoute();
  const slug = params.slug ?? '';
  const name = useSignal<string | null>(null);
  useEffect(() => {
    let current = true;
    listOverlays()
      .then((overlays) => {
        if (current) name.value = overlays.find((o) => o.slug === slug)?.name ?? null;
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [slug, name]);

  return (
    <StreamControlLayout page="overlays">
      <section class="ht-plate flex flex-col gap-2">
        <h2 class="ht-plate-title">{name.value ?? slug}</h2>
        <p class="m-0 text-sm text-text-muted">The editor is coming next.</p>
        <a href="/stream-control/overlays" class="text-sm text-brand-500 hover:underline">
          Back to the overlays
        </a>
      </section>
    </StreamControlLayout>
  );
}
