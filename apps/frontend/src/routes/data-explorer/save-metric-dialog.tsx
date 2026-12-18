import {
  BUILTIN_SLUGS,
  METRIC_SLUG_PATTERN,
  metricSlugFromName,
  type DroppedPart,
} from '@iracing-engineer/types';
import { batch, useComputed, useSignal } from '@preact/signals';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { Field, Modal } from '@/components/dialog';
import type { Outcome } from '@/models/overlay-list.model';

export interface MetricFormValues {
  name: string;
  slug: string;
  description: string | null;
}

interface SaveMetricDialogProps {
  /** `save` names a new metric; `rename` edits a saved one's name, slug and description. */
  mode: 'save' | 'rename';
  initial?: MetricFormValues;
  /** The caller's other metrics' slugs, which this one may not take. */
  taken: ReadonlySet<string>;
  /** What the query had that a metric leaves out (save only). */
  dropped?: readonly DroppedPart[];
  onSubmit: (values: MetricFormValues) => Promise<Outcome<unknown>>;
  onClose: () => void;
}

/** What is wrong with a slug as typed, or null: the format, a built-in's, or one of the caller's. */
export function slugProblem(slug: string, taken: ReadonlySet<string>): string | null {
  if (!slug) return 'Give the metric a slug';
  if (!METRIC_SLUG_PATTERN.test(slug))
    return 'Lowercase letters, digits and _, starting with a letter (40 at most)';
  if (BUILTIN_SLUGS.includes(slug)) return 'A built-in metric has this slug';
  if (taken.has(slug)) return 'One of your metrics has this slug';
  return null;
}

/**
 * Names a metric: its name, a slug derived from the name until edited and checked as typed, and a description. The
 * template paths show where an overlay reads it (Docs/Specs/metric-builder.md §2).
 */
export function SaveMetricDialog({
  mode,
  initial,
  taken,
  dropped = [],
  onSubmit,
  onClose,
}: SaveMetricDialogProps) {
  const name = useSignal(initial?.name ?? '');
  const slug = useSignal(initial?.slug ?? '');
  const slugEdited = useSignal(initial !== undefined);
  const description = useSignal(initial?.description ?? '');
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  const problem = useComputed(() => slugProblem(slug.value, taken));
  const renamed = mode === 'rename' && initial !== undefined && slug.value !== initial.slug;
  const leftOut = dropped.filter((d) => d !== 'sessions');

  return (
    <Modal title={mode === 'save' ? 'Save as metric' : 'Rename metric'} onClose={onClose}>
      <form
        class="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.value.trim()) {
            error.value = 'Give the metric a name';
            return;
          }
          if (problem.value) {
            error.value = problem.value;
            return;
          }
          batch(() => {
            pending.value = true;
            error.value = null;
          });
          const outcome = await onSubmit({
            name: name.value.trim(),
            slug: slug.value,
            description: description.value.trim() || null,
          });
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
                if (!slugEdited.value) slug.value = metricSlugFromName(text);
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
            aria-invalid={problem.value !== null}
            onInput={(e) => {
              const text = e.currentTarget.value;
              batch(() => {
                slug.value = text;
                slugEdited.value = true;
              });
            }}
          />
        </Field>
        {problem.value && slug.value && <p class="m-0 text-xs text-danger-500">{problem}</p>}
        {renamed && (
          <p class="m-0 text-xs text-text-muted">
            Templates that read <code>metrics.{initial?.slug}</code> will need the new slug.
          </p>
        )}
        <Field label="Description">
          <input
            name="description"
            class={INPUT}
            value={description}
            onInput={(e) => (description.value = e.currentTarget.value)}
          />
        </Field>
        <p class="m-0 text-xs text-text-muted">
          In overlays: <code>metrics.{slug.value || '…'}.player</code>,{' '}
          <code>metrics.{slug.value || '…'}.session</code>
        </p>
        {leftOut.length > 0 && (
          <p class="m-0 text-xs text-text-muted">
            The {leftOut.map((d) => (d === 'cars' ? 'car' : 'driver')).join(' and ')} filter is left
            out: an overlay picks who a metric is about with an alias.
          </p>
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
            {pending.value ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
