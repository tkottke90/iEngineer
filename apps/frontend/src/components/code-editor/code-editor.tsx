import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

type CM = typeof import('./cm');
let cmPromise: Promise<CM> | null = null;

/** CodeMirror, imported once on first use: its own chunk, downloaded only by the editor. */
export function loadCodeMirror(): Promise<CM> {
  cmPromise ??= import('./cm');
  return cmPromise;
}

export interface EditorHandle {
  /** Puts the cursor on a 1-based line (and column) and scrolls it into view. */
  jump(line: number, column: number | null): void;
  /** Inserts text at the cursor. */
  insert(text: string): void;
  /** Inserts a Utility template, chosen by whether the cursor is inside a Nunjucks tag, its placeholder selected. */
  insertTemplate(choose: (inTag: boolean) => string): void;
  /** Formats the open file, where its type has a formatter. */
  format(): void;
  /**
   * Forgets a file's state (after a rename, a delete or an upload over it). When it is the open file, the editor
   * reloads it from `text`.
   */
  forget(path: string, text?: string): void;
}

interface CodeEditorProps {
  /** The open file; its language comes from the extension. */
  path: string;
  /** The file's text when it is first opened; edits flow out through onChange. */
  doc: string;
  onChange: (path: string, doc: string) => void;
  onSave: () => void;
  onReady?: (handle: EditorHandle | null) => void;
  /** Refuse edits (a viewer's overlay or style). Fixed for the editor's life: key the editor on it. */
  readOnly?: boolean;
}

/**
 * One CodeMirror view for every file. Each file keeps its own state (undo history, cursor, scroll) while the page is
 * open, so switching files and back loses nothing.
 */
export function CodeEditor({
  path,
  doc,
  onChange,
  onSave,
  onReady,
  readOnly = false,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const loading = useSignal(true);
  const view = useRef<EditorView | null>(null);
  const cm = useRef<CM | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const shown = useRef<string | null>(null);
  // The latest callbacks, without rebuilding states when they change.
  const handlers = useRef({ onChange, onSave });
  handlers.current = { onChange, onSave };

  const stateFor = (lib: CM, file: string, text: string): EditorState =>
    states.current.get(file) ??
    lib.stateFor(
      text,
      file,
      {
        onChange: (next) => handlers.current.onChange(file, next),
        onSave: () => handlers.current.onSave(),
      },
      readOnly,
    );

  useEffect(() => {
    let cancelled = false;
    void loadCodeMirror().then((lib) => {
      if (cancelled || !host.current) return;
      cm.current = lib;
      view.current = new lib.EditorView({ parent: host.current, state: stateFor(lib, path, doc) });
      shown.current = path;
      loading.value = false;
      onReady?.({
        jump: (line, column) => view.current && lib.jumpTo(view.current, line, column),
        insert: (text) => view.current && lib.insertAtCursor(view.current, text),
        insertTemplate: (choose) => view.current && lib.insertTemplate(view.current, choose),
        format: () => {
          if (!view.current || !shown.current) return;
          lib.formatDocument(view.current, shown.current);
          view.current.focus();
        },
        forget: (file, text) => {
          states.current.delete(file);
          if (view.current && shown.current === file && text !== undefined) {
            view.current.setState(stateFor(lib, file, text));
          }
        },
      });
    });
    return () => {
      cancelled = true;
      onReady?.(null);
      view.current?.destroy();
      view.current = null;
    };
    // The view is built once; switching files swaps its state below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    const lib = cm.current;
    if (!v || !lib || shown.current === path) return;
    if (shown.current) states.current.set(shown.current, v.state);
    v.setState(stateFor(lib, path, doc));
    shown.current = path;
    // doc is only the text a file opens with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  return (
    <div class="relative h-full min-h-0 overflow-hidden" ref={host}>
      {loading.value && <p class="m-0 p-3 text-sm text-text-muted">Loading the editor…</p>}
    </div>
  );
}
