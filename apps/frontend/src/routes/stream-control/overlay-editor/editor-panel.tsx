import { useComputed, useSignal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { CodeEditor, type EditorHandle } from '@/components/code-editor/code-editor';
import type { OverlayEditor } from '@/models/overlay-editor.model';
import type { DataSource } from '@/services/overlays.service';
import { cn } from '@/utilities/cn';
import type { OverlayUtility } from '@iracing-engineer/types';
import { sizeText } from '../overlays.utils';
import { fitScale, type Box } from './fit';
import { usePreview } from './use-preview';

export type PanelView = 'editor' | 'preview';

const VIEW_KEY = 'iengineer.overlayEditor.view';
const SOURCE_KEY = 'iengineer.overlayEditor.source';

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return (allowed as readonly string[]).includes(value ?? '') ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice still applies to this page.
  }
}

export const readView = (): PanelView => read(VIEW_KEY, ['editor', 'preview'] as const, 'editor');
/** Live or sample data, for the preview and the Fields and Metrics tabs alike. */
export const readSource = (): DataSource => read(SOURCE_KEY, ['live', 'sample'] as const, 'live');

export type PendingInsert = { kind: 'text'; text: string } | { kind: 'template'; entry: OverlayUtility };

function apply(h: EditorHandle, p: PendingInsert): void {
  if (p.kind === 'text') h.insert(p.text);
  else h.insertTemplate((inTag) => (inTag && p.entry.inTag) || p.entry.outside);
}

interface EditorPanelProps {
  editor: OverlayEditor;
  view: Signal<PanelView>;
  source: Signal<DataSource>;
  /** A snippet from Fields or Metrics, or a Utility entry, inserted at the cursor once the editor shows. */
  pendingInsert: Signal<PendingInsert | null>;
  handle: { current: EditorHandle | null };
  onSave: () => void;
  /** The save status, at the end of the header row. */
  status?: ComponentChildren;
}

/** Editor ⇄ Preview: the open file, or the overlay rendered as edited (Docs/Specs/stream-control-overlay-editor.md §3). */
export function EditorPanel({ editor, view, source, pendingInsert, handle, onSave, status }: EditorPanelProps) {
  const previewShown = useComputed(() => view.value === 'preview');
  const preview = usePreview(editor, previewShown);
  const pendingJump = useRef<{ line: number; column: number | null } | null>(null);
  const path = editor.active.value;
  const file = editor.file(path);
  const renderError = preview.result.value?.error ?? null;
  const warn = renderError !== null || preview.failure.value !== null;
  // Read here so a queued snippet renders this panel, which runs the effect below.
  const queued = pendingInsert.value;

  const show = (next: PanelView) => {
    view.value = next;
    remember(VIEW_KEY, next);
  };

  const jump = () => {
    if (!renderError?.file) return;
    pendingJump.current = { line: renderError.line ?? 1, column: renderError.column };
    editor.open(renderError.file);
    show('editor');
  };

  // A jump or an insert waits for the editor: it may be switching files, coming back into view, or still loading.
  useEffect(() => {
    if (!handle.current || view.value !== 'editor') return;
    const target = pendingJump.current;
    if (target) {
      pendingJump.current = null;
      handle.current.jump(target.line, target.column);
    }
    if (queued !== null) {
      pendingInsert.value = null;
      apply(handle.current, queued);
    }
  });

  return (
    <section aria-label="Editor" class="flex h-full min-h-0 flex-col gap-2">
      <div class="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="View" class="flex gap-1">
          <button type="button" class={KEY} aria-pressed={view.value === 'editor'} onClick={() => show('editor')}>
            Editor
          </button>
          <button type="button" class={KEY} aria-pressed={view.value === 'preview'} onClick={() => show('preview')}>
            Preview{warn ? ' ⚠' : ''}
          </button>
        </div>
        {view.value === 'editor' ? (
          <span class="min-w-0 truncate text-sm text-text-muted">{path}</span>
        ) : (
          <div role="group" aria-label="Data" class="flex gap-1">
            {(['live', 'sample'] as const).map((s) => (
              <button
                key={s}
                type="button"
                class={KEY}
                aria-pressed={source.value === s}
                onClick={() => {
                  source.value = s;
                  remember(SOURCE_KEY, s);
                }}
              >
                {s === 'live' ? 'Live' : 'Sample'}
              </button>
            ))}
          </div>
        )}
        {status}
      </div>

      {/* The code editor stays mounted while the preview shows: each file's undo history lives in it. */}
      <div class={cn('min-h-0 flex-1 overflow-hidden rounded-theme-sm border border-border-lo', view.value !== 'editor' && 'hidden')}>
        {file && !file.text ? (
          <BinaryFile slug={editor.slug} path={path} contentType={file.contentType} size={file.size} />
        ) : (
          <CodeEditor
            path={path}
            doc={editor.content(path)}
            onChange={(p, text) => editor.edit(p, text)}
            onSave={onSave}
            onReady={(h) => {
              handle.current = h;
              const target = pendingJump.current;
              if (h && target && view.peek() === 'editor') {
                pendingJump.current = null;
                h.jump(target.line, target.column);
              }
              const next = pendingInsert.peek();
              if (h && next !== null && view.peek() === 'editor') {
                pendingInsert.value = null;
                apply(h, next);
              }
            }}
          />
        )}
      </div>

      {view.value === 'preview' && (
        <>
          {preview.failure.value && (
            <p role="alert" class="m-0 text-sm text-danger-500">
              {preview.failure}
            </p>
          )}
          {renderError && (
            <button
              type="button"
              class="cursor-pointer rounded-theme-sm bg-danger-500/15 px-2 py-1 text-left text-sm text-danger-500 hover:bg-danger-500/25"
              onClick={jump}
            >
              {renderError.file ? `${renderError.file}${renderError.line ? `:${renderError.line}` : ''}  ` : ''}
              {renderError.message}
            </button>
          )}
          <Stage
            url={preview.result.value?.url ?? null}
            renders={preview.renders.value}
            sample={source.value === 'sample'}
            width={editor.meta.value?.width ?? null}
            height={editor.meta.value?.height ?? null}
          />
        </>
      )}
    </section>
  );
}

interface StageProps {
  url: string | null;
  renders: number;
  sample: boolean;
  width: number | null;
  height: number | null;
}

// A checkerboard, so transparent parts of the overlay show as OBS would composite them.
const CHECKER =
  'bg-[length:16px_16px] bg-[position:0_0,8px_8px] bg-[image:linear-gradient(45deg,var(--color-surface-alt)_25%,transparent_25%,transparent_75%,var(--color-surface-alt)_75%),linear-gradient(45deg,var(--color-surface-alt)_25%,transparent_25%,transparent_75%,var(--color-surface-alt)_75%)]';

function Stage({ url, renders, sample, width, height }: StageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const box = useSignal<Box>({ width: 0, height: 0 });

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      box.value = { width: r.width, height: r.height };
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [box]);

  const sized = width !== null && height !== null;
  const fit = sized ? fitScale(width, height, box.value) : null;
  const src = url ? `${url}${sample ? '?source=sample' : ''}` : null;

  return (
    <div ref={stage} class={cn('relative min-h-0 flex-1 overflow-hidden rounded-theme-sm border border-border-lo', CHECKER)}>
      {src === null ? (
        <p class="m-0 p-3 text-sm text-text-muted">Rendering…</p>
      ) : (
        // A new key reloads the frame: the session keeps its URL while its files change.
        <iframe
          key={`${renders}-${sample}`}
          title="Overlay preview"
          src={src}
          class="absolute top-0 left-0 border-0 bg-transparent"
          style={
            fit
              ? { width: `${width}px`, height: `${height}px`, transformOrigin: '0 0', transform: `translate(${fit.left}px, ${fit.top}px) scale(${fit.scale})` }
              : { width: '100%', height: '100%' }
          }
        />
      )}
    </div>
  );
}

function BinaryFile({ slug, path, contentType, size }: { slug: string; path: string; contentType: string; size: number }) {
  if (contentType.startsWith('image/')) {
    return (
      <div class="flex h-full items-center justify-center overflow-auto p-4">
        <img src={`/o/${slug}/${path}`} alt={path} class="max-h-full max-w-full" />
      </div>
    );
  }
  return (
    <p class="m-0 p-3 text-sm text-text-muted">
      {contentType} · {sizeText(size)}. This file cannot be edited here; upload a new version to replace it.
    </p>
  );
}
