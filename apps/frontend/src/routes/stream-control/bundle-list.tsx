import { batch, useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { Plus } from 'lucide-preact';
import { useLocation } from 'preact-iso';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { Field, Modal } from '@/components/dialog';
import { parseShow, type Outcome, type Show } from '@/models/overlay-list.model';
import { MAX_HEIGHT, MAX_WIDTH, SLUG_RE, slugFromName } from './overlays.utils';

// The list pages' shared parts, for Overlays and Styles (Docs/Specs/stream-control-styles.md §3).

interface CardGridProps {
  /** The list's accessible name: `Overlays`, `Styles`. */
  label: string;
  /** The first card's text: `New overlay`. */
  newLabel: string;
  onNew: () => void;
  children: ComponentChildren;
}

/** The cards in a grid, after a card that starts a new one. */
export function CardGrid({ label, newLabel, onNew, children }: CardGridProps) {
  return (
    <ul aria-label={label} class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
      <li>
        <button
          type="button"
          class="flex h-full min-h-40 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-theme border-2 border-dashed border-border text-text-muted hover:border-brand-500 hover:text-text"
          onClick={onNew}
        >
          <Plus size={24} aria-hidden="true" />
          {newLabel}
        </button>
      </li>
      {children}
    </ul>
  );
}

const SHOWS: { show: Show; label: string }[] = [
  { show: 'all', label: 'All' },
  { show: 'mine', label: 'Mine' },
  { show: 'shared', label: 'Shared with me' },
];

/** The list's filter, kept in the URL as `?show=` so a reload or a link keeps it (Docs/Specs/overlay-ownership.md §3). */
export function useShow(): [Show, (next: Show) => void] {
  const { path, query, route } = useLocation();
  return [
    parseShow(query.show),
    (next) => route(next === 'all' ? path : `${path}?show=${next}`, true),
  ];
}

/** All | Mine | Shared with me. */
export function ShowFilter({ value, onChange }: { value: Show; onChange: (next: Show) => void }) {
  return (
    <div role="group" aria-label="Show" class="flex flex-wrap gap-2">
      {SHOWS.map(({ show, label }) => (
        <button
          key={show}
          type="button"
          class={KEY}
          aria-pressed={show === value}
          onClick={() => onChange(show)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** What an empty filtered list says. */
export function emptyText(show: Show, noun: string, all: string): string {
  if (show === 'mine') return `You own no ${noun}s.`;
  if (show === 'shared') return `No ${noun}s are shared with you.`;
  return all;
}

/** Who shares an item with the caller, under its slug on a viewer's card. */
export function SharedBy({ owner }: { owner: { displayName: string } | null }) {
  return (
    <span class="block truncate text-xs text-text-muted">
      Shared by {owner?.displayName ?? 'someone'}
    </span>
  );
}

/** Why the list could not be read, with Retry. */
export function ListError({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <p role="alert" class="m-0 flex items-center gap-3 text-sm text-danger-500">
      {error}
      <button type="button" class={KEY} onClick={onRetry}>
        Retry
      </button>
    </p>
  );
}

export interface DialogValues {
  name: string;
  slug: string;
  width: number | null;
  height: number | null;
}

interface BundleDialogProps {
  /** For the name message: `Give the {noun} a name`. */
  noun: string;
  title: string;
  submitLabel: string;
  pendingLabel: string;
  initial?: { name: string; slug: string };
  /** New overlays take a size; a copy keeps the original's. */
  withSize?: boolean;
  onSubmit: (values: DialogValues) => Promise<Outcome<unknown>>;
  onClose: () => void;
}

/** Name, slug (filled from the name until edited) and optional size, for a new overlay or style, or a copy. */
export function BundleDialog({
  noun,
  title,
  submitLabel,
  pendingLabel,
  initial,
  withSize,
  onSubmit,
  onClose,
}: BundleDialogProps) {
  const name = useSignal(initial?.name ?? '');
  const slug = useSignal(initial?.slug ?? '');
  const slugEdited = useSignal(initial !== undefined);
  const width = useSignal('');
  const height = useSignal('');
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);

  const validate = (): string | DialogValues => {
    if (!name.value.trim()) return `Give the ${noun} a name`;
    if (!SLUG_RE.test(slug.value))
      return 'Slug: lowercase letters, digits and -, not starting with -';
    const size = (text: string, max: number, label: string): number | null | string => {
      if (!text.trim()) return null;
      const n = Number(text);
      return Number.isInteger(n) && n >= 1 && n <= max
        ? n
        : `${label}: a whole number from 1 to ${max}`;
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
              <input
                name="width"
                class={INPUT}
                inputMode="numeric"
                placeholder="Any"
                value={width}
                onInput={(e) => (width.value = e.currentTarget.value)}
              />
            </Field>
            <Field label="Height">
              <input
                name="height"
                class={INPUT}
                inputMode="numeric"
                placeholder="Any"
                value={height}
                onInput={(e) => (height.value = e.currentTarget.value)}
              />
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
