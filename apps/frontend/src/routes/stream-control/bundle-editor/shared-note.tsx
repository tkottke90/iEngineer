import type { Owner } from '@iracing-engineer/types';
import { KEY } from '@/components/camera/camera-controls';
import type { Outcome } from '@/models/overlay-list.model';
import { cn } from '@/utilities/cn';
import { BundleDialog } from '../bundle-list';
import { freeCopySlug } from '../overlays.utils';

// What a viewer sees of an overlay or style shared with them (Docs/Specs/overlay-ownership.md §3).

/** Atop a viewer's side column: who shares it, and Make a copy. */
export function SharedNote({ owner, onCopy }: { owner: Owner | null; onCopy: () => void }) {
  return (
    <section aria-label="Shared with you" class="ht-plate flex flex-col gap-2">
      <p class="m-0 text-sm">
        Shared by <strong>{owner?.displayName ?? 'someone'}</strong>. You can view it and make your
        own copy.
      </p>
      <button type="button" class={cn(KEY, 'self-start')} onClick={onCopy}>
        Make a copy
      </button>
    </section>
  );
}

interface CopyDialogProps {
  noun: string;
  name: string;
  slug: string;
  copy: (values: { newSlug: string; newName: string }) => Promise<Outcome<{ path: string }>>;
  /** The copy is made: open it, by its path. */
  onCopied: (path: string) => void;
  onClose: () => void;
}

/** Name and slug for a viewer's own copy; the copy opens once made. */
export function CopyDialog({ noun, name, slug, copy, onCopied, onClose }: CopyDialogProps) {
  return (
    <BundleDialog
      noun={noun}
      title={`Copy ${name}`}
      submitLabel="Make a copy"
      pendingLabel="Copying…"
      initial={{ name: `${name} (copy)`, slug: freeCopySlug(slug, new Set()) }}
      onClose={onClose}
      onSubmit={async (v) => {
        const outcome = await copy({ newSlug: v.slug, newName: v.name });
        if (outcome.ok) onCopied(outcome.value.path);
        return outcome;
      }}
    />
  );
}
