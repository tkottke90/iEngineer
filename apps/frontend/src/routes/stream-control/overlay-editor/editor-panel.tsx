import { CodeEditor, type EditorHandle } from '@/components/code-editor/code-editor';
import type { OverlayEditor } from '@/models/overlay-editor.model';
import { sizeText } from '../overlays.utils';

interface EditorPanelProps {
  editor: OverlayEditor;
  handle: { current: EditorHandle | null };
  onSave: () => void;
}

/** The open file: CodeMirror for text, the image or a note for anything else (Docs/Specs/stream-control-overlay-editor.md §3). */
export function EditorPanel({ editor, handle, onSave }: EditorPanelProps) {
  const path = editor.active.value;
  const file = editor.file(path);

  return (
    <section aria-label="Editor" class="flex h-full min-h-0 flex-col gap-2">
      <div class="flex items-center gap-3">
        <span class="truncate text-sm text-text-muted">{path}</span>
      </div>
      <div class="min-h-0 flex-1 overflow-hidden rounded-theme-sm border border-border-lo">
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
            }}
          />
        )}
      </div>
    </section>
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
