import type { StyleListItem } from '@iracing-engineer/types';
import { useComputed, useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, DANGER_KEY } from '@/components/dialog';
import { StyleList } from '@/models/style-list.model';
import { BundleDialog, CardGrid, ListError } from '../bundle-list';
import { freeCopySlug, sizeText, updatedLabel } from '../overlays.utils';
import { StreamControlLayout } from '../stream-control';

// Stream Control → Styles: the style cards and their dialogs (Docs/Specs/stream-control-styles.md §1).

export const STYLES = '/stream-control/styles';
export const styleEditorPath = (slug: string) => `${STYLES}/${slug}`;
export const overlayEditorPath = (slug: string) => `/stream-control/overlays/${slug}`;

type DialogState =
  | { kind: 'create' }
  | { kind: 'duplicate'; style: StyleListItem }
  | { kind: 'delete'; style: StyleListItem }
  | null;

/** `/stream-control/styles`. */
export function StreamStyles() {
  const list = useMemo(() => new StyleList(), []);
  const dialog = useSignal<DialogState>(null);
  const { route } = useLocation();

  useEffect(() => {
    void list.load();
  }, [list]);

  const sorted = useComputed(() => [...list.items.value].sort((a, b) => a.name.localeCompare(b.name)));
  const taken = useComputed(() => new Set(list.items.value.map((s) => s.slug)));
  const status = list.status.value;
  const open = dialog.value;
  const close = () => {
    dialog.value = null;
  };

  return (
    <StreamControlLayout page="styles">
      <div class="flex flex-col gap-4">
        {status === 'error' && <ListError error={list.error.value} onRetry={() => void list.load()} />}
        {status === 'loading' && sorted.value.length === 0 ? (
          <p class="m-0 text-sm text-text-muted">Loading styles…</p>
        ) : (
          <CardGrid label="Styles" newLabel="New style" onNew={() => (dialog.value = { kind: 'create' })}>
            {sorted.value.map((style) => (
              <StyleCard
                key={style.slug}
                style={style}
                onDuplicate={() => (dialog.value = { kind: 'duplicate', style })}
                onDelete={() => (dialog.value = { kind: 'delete', style })}
              />
            ))}
          </CardGrid>
        )}
        {status === 'ready' && sorted.value.length === 0 && (
          <p class="m-0 text-sm text-text-muted">No styles yet: create one, then attach it to an overlay in its Settings.</p>
        )}
      </div>

      {open?.kind === 'create' && (
        <BundleDialog
          noun="style"
          title="New style"
          submitLabel="Create"
          pendingLabel="Creating…"
          onClose={close}
          onSubmit={async (v) => {
            const outcome = await list.create({ slug: v.slug, name: v.name });
            if (outcome.ok) route(styleEditorPath(outcome.value.slug));
            return outcome;
          }}
        />
      )}
      {open?.kind === 'duplicate' && (
        <BundleDialog
          noun="style"
          title={`Duplicate ${open.style.name}`}
          submitLabel="Duplicate"
          pendingLabel="Duplicating…"
          initial={{ name: `${open.style.name} (copy)`, slug: freeCopySlug(open.style.slug, taken.peek()) }}
          onClose={close}
          onSubmit={async (v) => {
            const outcome = await list.duplicate(open.style.slug, { newSlug: v.slug, newName: v.name });
            if (outcome.ok) close();
            return outcome;
          }}
        />
      )}
      {open?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${open.style.name}`}
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          onClose={close}
          onConfirm={async () => {
            const outcome = await list.remove(open.style.slug);
            if (outcome.ok) close();
            return outcome;
          }}
        >
          Delete <strong>{open.style.name}</strong> and all its files?
        </ConfirmDialog>
      )}
    </StreamControlLayout>
  );
}

interface StyleCardProps {
  style: StyleListItem;
  onDuplicate: () => void;
  onDelete: () => void;
}

function StyleCard({ style, onDuplicate, onDelete }: StyleCardProps) {
  const files = `${style.files} ${style.files === 1 ? 'file' : 'files'}`;
  return (
    <li class="ht-plate flex flex-col gap-3" aria-label={style.name}>
      <div class="min-w-0">
        <a href={styleEditorPath(style.slug)} class="block truncate font-semibold text-text hover:text-brand-500">
          {style.name}
        </a>
        <span class="block truncate text-xs text-text-muted">{style.slug}</span>
      </div>
      <UsedBy overlays={style.usedBy} />
      <p class="m-0 text-sm text-text-muted">
        {files} · {sizeText(style.bytes)} · updated {updatedLabel(style.updatedAt, Date.now())}
      </p>
      <div class="mt-auto flex flex-wrap gap-2">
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

/** The overlays a style is attached to, each linking to its editor. */
export function UsedBy({ overlays }: { overlays: readonly { slug: string; name: string }[] }) {
  return (
    <p class="m-0 text-sm">
      <span class="text-xs font-semibold tracking-widest text-text-muted uppercase">Used by </span>
      {overlays.length === 0 ? (
        <span class="text-text-muted">Not used</span>
      ) : (
        overlays.map((o, i) => (
          <span key={o.slug}>
            {i > 0 && ', '}
            <a href={overlayEditorPath(o.slug)} class="text-brand-500 hover:underline">
              {o.name}
            </a>
          </span>
        ))
      )}
    </p>
  );
}
