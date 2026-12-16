import type { EditorFile } from '@iracing-engineer/types';
import { batch, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import type { OverlayEditor } from '@/models/overlay-editor.model';
import { overlayError } from '@/models/overlay-list.model';
import { getStyle } from '@/services/styles.service';
import { ENTRY, sizeText, STYLE_ENTRY } from '../overlays.utils';
import { styleEditorPath } from '../styles/styles';
import { styleAssetSnippet } from './references.utils';

const NOTE = 'm-0 px-2 py-1.5 text-xs text-text-muted';

interface StyleAssetsProps {
  editor: OverlayEditor;
  onInsert: (text: string) => void;
  read?: typeof getStyle;
}

/**
 * The chosen style's files under the overlay's own, each inserted at the cursor on a click
 * (Docs/Specs/stream-control-style-assets.md). `style.css` is left out: the style injects it already.
 */
export function StyleAssets({ editor, onInsert, read = getStyle }: StyleAssetsProps) {
  const slug = editor.settings.value?.styleSlug ?? null;
  const name = editor.styles.value.find((s) => s.slug === slug)?.name ?? slug;
  const files = useSignal<EditorFile[] | null>(null);
  const error = useSignal<string | null>(null);
  // The slug a request is for: an answer for a style no longer chosen is dropped.
  const current = useRef<string | null>(null);

  const load = async (from: string) => {
    current.current = from;
    batch(() => {
      files.value = null;
      error.value = null;
    });
    try {
      const data = await read(from);
      if (current.current === from) files.value = data.files.filter((f) => f.path !== STYLE_ENTRY).sort((a, b) => a.path.localeCompare(b.path));
    } catch (e) {
      if (current.current === from) error.value = overlayError(e, 'style');
    }
  };

  useEffect(() => {
    if (slug) void load(slug);
    else current.current = null;
    // load reads nothing that changes but the slug it is given.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  if (!slug) {
    return (
      <section aria-label="Style files" class="mt-8 border-t border-border-lo pt-2">
        <p class={NOTE}>No style. Choose one in Settings to use its files here.</p>
      </section>
    );
  }

  // Where the insert goes: the open file when it is text, else the entry the page opens first. Read here, so the rows'
  // tooltips follow the open file.
  const open = editor.active.value;
  const target = editor.file(open)?.text ? open : ENTRY;

  return (
    <section aria-label="Style files" class="mt-8 border-t border-border-lo pt-2">
      <h3 class="m-0 px-2 pb-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
        Style ·{' '}
        <a href={styleEditorPath(slug)} class="text-brand-500 hover:underline">
          {name}
        </a>
      </h3>
      {error.value ? (
        <p role="alert" class="m-0 flex items-center gap-3 px-2 py-1.5 text-xs text-danger-500">
          Couldn't read {name}
          <button type="button" class={KEY} onClick={() => void load(slug)}>
            Retry
          </button>
        </p>
      ) : files.value === null ? (
        <p class={NOTE}>Loading {name}…</p>
      ) : files.value.length === 0 ? (
        <p class={NOTE}>{name} has no other files.</p>
      ) : (
        <ul class="m-0 list-none p-0">
          {files.value.map((f) => {
            const snippet = styleAssetSnippet(slug, f.path, target);
            return (
              <li key={f.path} class="border-b border-border-lo">
                <button
                  type="button"
                  title={snippet}
                  class="flex w-full min-w-0 cursor-pointer items-baseline gap-2 px-2 py-1.5 text-left text-sm hover:bg-surface-alt"
                  onClick={() => onInsert(snippet)}
                >
                  <span class="min-w-0 flex-1 truncate">{f.path}</span>
                  <span class="shrink-0 text-xs text-text-muted">{sizeText(f.size)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
