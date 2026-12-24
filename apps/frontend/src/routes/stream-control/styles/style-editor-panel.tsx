import { useSignal, useSignalEffect } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { CodeEditor, type EditorHandle } from '@/components/code-editor/code-editor';
import { FormatButton } from '@/components/code-editor/format-button';
import type { StyleEditor } from '@/models/style-editor.model';
import { cn } from '@/utilities/cn';
import { BinaryFile, CHECKER, ViewButtons, type PanelView } from '../bundle-editor/file-view';
import { extensionOf, isPicture } from '../overlays.utils';

interface StyleEditorPanelProps {
  editor: StyleEditor;
  handle: { current: EditorHandle | null };
  onSave: () => void;
  /** The save status, at the end of the header row. */
  status?: ComponentChildren;
}

/** Editor ⇄ Preview for a style's file; only an image or SVG has a preview (Docs/Specs/stream-control-styles.md §2). */
export function StyleEditorPanel({ editor, handle, onSave, status }: StyleEditorPanelProps) {
  const view = useSignal<PanelView>('editor');
  const path = editor.active.value;
  const file = editor.file(path);
  const picture = isPicture(path);

  // A CSS file or a font has nothing to preview: opening one goes back to the editor.
  useSignalEffect(() => {
    if (!isPicture(editor.active.value)) view.value = 'editor';
  });

  return (
    <section aria-label="Editor" class="flex h-full min-h-0 flex-col gap-2">
      <div class="flex flex-wrap items-center gap-3">
        <ViewButtons
          view={view.value}
          onShow={(next) => (view.value = next)}
          previewDisabled={!picture}
          previewTitle="Preview shows images and SVG files"
        />
        <span class="min-w-0 truncate text-sm text-text-muted">{path}</span>
        {view.value === 'editor' && (
          <FormatButton path={path} readOnly={editor.readOnly.value} handle={handle} />
        )}
        {status}
      </div>

      {/* The code editor stays mounted while the preview shows: each file's undo history lives in it. */}
      <div
        class={cn(
          'min-h-0 flex-1 overflow-hidden rounded-theme-sm border border-border-lo',
          view.value !== 'editor' && 'hidden',
        )}
      >
        {file && !file.text ? (
          <BinaryFile
            src={editor.fileUrl(path)}
            path={path}
            contentType={file.contentType}
            size={file.size}
          />
        ) : (
          <CodeEditor
            key={editor.readOnly.value ? 'read-only' : 'editable'}
            readOnly={editor.readOnly.value}
            path={path}
            doc={editor.content(path)}
            onChange={(p, text) => editor.edit(p, text)}
            onSave={onSave}
            onReady={(h) => {
              handle.current = h;
            }}
          />
        )}
      </div>
      {view.value === 'preview' && picture && (
        <div
          class={cn(
            'flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-theme-sm border border-border-lo p-4',
            CHECKER,
          )}
        >
          <img
            src={pictureSrc(editor, path)}
            alt={`Preview of ${path}`}
            class="max-h-full max-w-full"
          />
        </div>
      )}
    </section>
  );
}

/** An SVG from its current text, so unsaved edits show; any other picture from its saved file. */
export function pictureSrc(editor: StyleEditor, path: string): string {
  if (extensionOf(path) === 'svg')
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(editor.content(path))}`;
  return editor.fileUrl(path);
}
