import type { ComponentChildren } from 'preact';
import { KEY } from '@/components/camera/camera-controls';
import { sizeText } from '../overlays.utils';

// The editor panel's shared parts, for the overlay and style editors (Docs/Specs/stream-control-styles.md §3).

export type PanelView = 'editor' | 'preview';

// A checkerboard, so transparent parts show as OBS would composite them.
export const CHECKER =
  'bg-[length:16px_16px] bg-[position:0_0,8px_8px] bg-[image:linear-gradient(45deg,var(--color-surface-alt)_25%,transparent_25%,transparent_75%,var(--color-surface-alt)_75%),linear-gradient(45deg,var(--color-surface-alt)_25%,transparent_25%,transparent_75%,var(--color-surface-alt)_75%)]';

interface ViewButtonsProps {
  view: PanelView;
  onShow: (view: PanelView) => void;
  /** The Preview button's text (a warning mark when the preview failed). */
  previewLabel?: ComponentChildren;
  previewDisabled?: boolean;
  /** Why Preview is disabled. */
  previewTitle?: string;
}

/** Editor | Preview. */
export function ViewButtons({
  view,
  onShow,
  previewLabel = 'Preview',
  previewDisabled = false,
  previewTitle,
}: ViewButtonsProps) {
  return (
    <div role="group" aria-label="View" class="flex gap-1">
      <button
        type="button"
        class={KEY}
        aria-pressed={view === 'editor'}
        onClick={() => onShow('editor')}
      >
        Editor
      </button>
      <button
        type="button"
        class={`${KEY} disabled:cursor-not-allowed disabled:opacity-50`}
        aria-pressed={view === 'preview'}
        disabled={previewDisabled}
        title={previewDisabled ? previewTitle : undefined}
        onClick={() => onShow('preview')}
      >
        {previewLabel}
      </button>
    </div>
  );
}

interface BinaryFileProps {
  /** Where the browser loads the saved file. */
  src: string;
  path: string;
  contentType: string;
  size: number;
}

/** A file the editor cannot edit: an image shows itself, anything else its type and size. */
export function BinaryFile({ src, path, contentType, size }: BinaryFileProps) {
  if (contentType.startsWith('image/')) {
    return (
      <div class="flex h-full items-center justify-center overflow-auto p-4">
        <img src={src} alt={path} class="max-h-full max-w-full" />
      </div>
    );
  }
  return (
    <p class="m-0 p-3 text-sm text-text-muted">
      {contentType} · {sizeText(size)}. This file cannot be edited here; upload a new version to
      replace it.
    </p>
  );
}
