import { batch, useSignal, type ReadonlySignal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { FileBundle, SaveResult } from '@/models/bundle-editor.model';

export interface SaveAction {
  saving: ReadonlySignal<boolean>;
  /** What failed in the last save, in a line; null when nothing did. */
  problem: ReadonlySignal<string | null>;
  /** Shown briefly after a save with nothing left over. */
  saved: ReadonlySignal<boolean>;
  /** Files changed elsewhere: the page asks Overwrite or Keep editing. */
  conflicts: ReadonlySignal<string[] | null>;
  run(): Promise<void>;
  overwrite(): Promise<void>;
  keepEditing(): void;
}

const SAVED_MS = 2_000;

const describe = (result: SaveResult): string | null =>
  result.errors.length === 0
    ? null
    : result.errors
        .map((e) => (e.path ? `${e.path} not saved: ${e.message}` : e.message))
        .join(' · ');

/** Save for the editor page: the sub-header's button, Cmd/Ctrl-S and CodeMirror's Mod-S all run it. */
export function useSave(editor: FileBundle, onMoved: (path: string) => void): SaveAction {
  const saving = useSignal(false);
  const problem = useSignal<string | null>(null);
  const saved = useSignal(false);
  const conflicts = useSignal<string[] | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const moved = useRef(onMoved);
  moved.current = onMoved;
  useEffect(() => () => clearTimeout(savedTimer.current), []);

  const action = useMemo<SaveAction>(() => {
    const settle = (result: SaveResult) => {
      clearTimeout(savedTimer.current);
      const clean = result.errors.length === 0 && result.conflicts.length === 0;
      batch(() => {
        saving.value = false;
        problem.value = describe(result);
        conflicts.value = result.conflicts.length > 0 ? result.conflicts : null;
        saved.value = clean;
      });
      if (clean) {
        savedTimer.current = setTimeout(() => {
          saved.value = false;
        }, SAVED_MS);
      }
      if (result.newPath) moved.current(result.newPath);
    };

    return {
      saving,
      problem,
      saved,
      conflicts,
      async run() {
        if (saving.peek() || editor.unsavedCount.peek() === 0) return;
        saving.value = true;
        settle(await editor.save());
      },
      async overwrite() {
        const paths = conflicts.peek();
        if (!paths) return;
        batch(() => {
          conflicts.value = null;
          saving.value = true;
        });
        settle(await editor.overwrite(paths));
      },
      keepEditing() {
        conflicts.value = null;
      },
    };
  }, [editor, saving, problem, saved, conflicts]);

  // Cmd/Ctrl-S anywhere on the page. CodeMirror handles it in the editor first and marks the event handled.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key.toLowerCase() !== 's' || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      void action.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [action]);

  return action;
}
