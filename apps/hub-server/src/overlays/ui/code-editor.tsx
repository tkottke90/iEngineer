import { useEffect, useRef, useState } from 'preact/hooks';
import type { EditorView } from '@codemirror/view';

type CM = typeof import('./cm.js');
let cmPromise: Promise<CM> | null = null;
/** Load CodeMirror once, on first use. */
export function loadCodeMirror(): Promise<CM> {
  cmPromise ??= import('./cm.js');
  return cmPromise;
}

export interface EditorHandle {
  jump(line: number, column: number | null): void;
  insert(text: string): void;
}

interface Props {
  path: string;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onReady?: (handle: EditorHandle | null) => void;
}

/**
 * CodeMirror editor for one file. Remounted per file (the parent keys it by
 * path), so each file starts with its own undo history.
 */
export function CodeEditor({ path, value, onChange, onSave, onReady }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  // Latest callbacks without re-creating the editor.
  const cb = useRef({ onChange, onSave });
  cb.current = { onChange, onSave };

  useEffect(() => {
    let view: EditorView | null = null;
    let cancelled = false;
    loadCodeMirror().then((cm) => {
      if (cancelled || !host.current) return;
      view = cm.createEditor({
        parent: host.current,
        doc: value,
        path,
        onChange: (doc) => cb.current.onChange(doc),
        onSave: () => cb.current.onSave(),
      });
      setLoading(false);
      onReady?.({
        jump: (line, column) => view && cm.jumpTo(view, line, column),
        insert: (text) => view && cm.insertAtCursor(view, text),
      });
    });
    return () => {
      cancelled = true;
      onReady?.(null);
      view?.destroy();
    };
    // value is only the initial document; edits flow out through onChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  return (
    <div class="code-editor" ref={host}>
      {loading && <p class="empty">Loading editor…</p>}
    </div>
  );
}
