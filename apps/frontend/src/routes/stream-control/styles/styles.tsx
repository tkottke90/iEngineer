import type { StyleListItem } from '@iracing-engineer/types';
import { useComputed, useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, DANGER_KEY } from '@/components/dialog';
import { attempt, shown } from '@/models/overlay-list.model';
import { StyleList } from '@/models/style-list.model';
import { getStyle, setStyleViewers } from '@/services/styles.service';
import { ShareDialog } from '../bundle-editor/share-dialog';
import {
  BundleDialog,
  CardGrid,
  ListError,
  SharedBy,
  ShowFilter,
  emptyText,
  useShow,
} from '../bundle-list';
import { freeCopySlug, sizeText, updatedLabel } from '../overlays.utils';
import { StreamControlLayout } from '../stream-control';

// Stream Control → Styles: the style cards and their dialogs (Docs/Specs/stream-control-styles.md §1).

export const STYLES = '/stream-control/styles';
// Editors by path (`<owner public id>/<slug>`).
export const styleEditorPath = (path: string) => `${STYLES}/${path}`;
export const overlayEditorPath = (path: string) => `/stream-control/overlays/${path}`;

type DialogState =
  | { kind: 'create' }
  // A viewer's copy opens in the editor; an owner's duplicate stays on the list.
  | { kind: 'duplicate'; style: StyleListItem; thenOpen: boolean }
  | { kind: 'delete'; style: StyleListItem }
  | { kind: 'share'; style: StyleListItem }
  | null;

/** `/stream-control/styles`. */
export function StreamStyles() {
  const list = useMemo(() => new StyleList(), []);
  const dialog = useSignal<DialogState>(null);
  const { route } = useLocation();
  const [show, setShow] = useShow();

  useEffect(() => {
    void list.load();
  }, [list]);

  const sorted = useComputed(() =>
    [...list.items.value].sort((a, b) => a.name.localeCompare(b.name)),
  );
  const visible = shown(sorted.value, show);
  // Slugs are unique per owner: a copy is the caller's, so only their own slugs are taken.
  const taken = useComputed(
    () => new Set(list.items.value.filter((s) => s.access === 'owner').map((s) => s.slug)),
  );
  const status = list.status.value;
  const open = dialog.value;
  const close = () => {
    dialog.value = null;
  };

  return (
    <StreamControlLayout page="styles">
      <div class="flex flex-col gap-4">
        <ShowFilter value={show} onChange={setShow} />
        {status === 'error' && (
          <ListError error={list.error.value} onRetry={() => void list.load()} />
        )}
        {status === 'loading' && sorted.value.length === 0 ? (
          <p class="m-0 text-sm text-text-muted">Loading styles…</p>
        ) : (
          <CardGrid
            label="Styles"
            newLabel="New style"
            onNew={() => (dialog.value = { kind: 'create' })}
          >
            {visible.map((style) => (
              <StyleCard
                key={style.path}
                style={style}
                onDuplicate={() =>
                  (dialog.value = { kind: 'duplicate', style, thenOpen: style.access === 'viewer' })
                }
                onDelete={() => (dialog.value = { kind: 'delete', style })}
                onShare={() => (dialog.value = { kind: 'share', style })}
              />
            ))}
          </CardGrid>
        )}
        {status === 'ready' && visible.length === 0 && (
          <p class="m-0 text-sm text-text-muted">
            {emptyText(
              show,
              'style',
              'No styles yet: create one, then attach it to an overlay in its Settings.',
            )}
          </p>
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
            if (outcome.ok) route(styleEditorPath(outcome.value.path));
            return outcome;
          }}
        />
      )}
      {open?.kind === 'duplicate' && (
        <BundleDialog
          noun="style"
          title={open.thenOpen ? `Copy ${open.style.name}` : `Duplicate ${open.style.name}`}
          submitLabel={open.thenOpen ? 'Make a copy' : 'Duplicate'}
          pendingLabel="Copying…"
          initial={{
            name: `${open.style.name} (copy)`,
            slug: freeCopySlug(open.style.slug, taken.peek()),
          }}
          onClose={close}
          onSubmit={async (v) => {
            const outcome = await list.duplicate(open.style.path, {
              newSlug: v.slug,
              newName: v.name,
            });
            if (outcome.ok && open.thenOpen) route(styleEditorPath(outcome.value.path));
            else if (outcome.ok) close();
            return outcome;
          }}
        />
      )}
      {open?.kind === 'share' && (
        <ShareDialog
          name={open.style.name}
          current={async () =>
            (await getStyle(open.style.path)).meta.viewers ?? { users: [], groups: [] }
          }
          save={(viewers) => attempt(() => setStyleViewers(open.style.path, viewers), 'style')}
          onClose={close}
        />
      )}
      {open?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${open.style.name}`}
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          onClose={close}
          onConfirm={async () => {
            const outcome = await list.remove(open.style.path);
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
  /** Duplicate for the owner; Make a copy for a viewer. */
  onDuplicate: () => void;
  onDelete: () => void;
  onShare: () => void;
}

function StyleCard({ style, onDuplicate, onDelete, onShare }: StyleCardProps) {
  const owner = style.access === 'owner';
  const files = `${style.files} ${style.files === 1 ? 'file' : 'files'}`;
  return (
    <li class="ht-plate flex flex-col gap-3" aria-label={style.name}>
      <div class="min-w-0">
        <a
          href={styleEditorPath(style.path)}
          class="block truncate font-semibold text-text hover:text-brand-500"
        >
          {style.name}
        </a>
        <span class="block truncate text-xs text-text-muted">{style.slug}</span>
        {!owner && <SharedBy owner={style.owner} />}
      </div>
      <UsedBy overlays={style.usedBy} />
      <p class="m-0 text-sm text-text-muted">
        {files} · {sizeText(style.bytes)} · updated {updatedLabel(style.updatedAt, Date.now())}
      </p>
      <div class="mt-auto flex flex-wrap gap-2">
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

/** The overlays a style is attached to, each linking to its editor. */
export function UsedBy({ overlays }: { overlays: readonly { path: string; name: string }[] }) {
  return (
    <p class="m-0 text-sm">
      <span class="text-xs font-semibold tracking-widest text-text-muted uppercase">Used by </span>
      {overlays.length === 0 ? (
        <span class="text-text-muted">Not used</span>
      ) : (
        overlays.map((o, i) => (
          <span key={o.path}>
            {i > 0 && ', '}
            <a href={overlayEditorPath(o.path)} class="text-brand-500 hover:underline">
              {o.name}
            </a>
          </span>
        ))
      )}
    </p>
  );
}
