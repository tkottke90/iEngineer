import { uploadName, type EditorFile } from '@iracing-engineer/types';
import { batch, useComputed, useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { MoreHorizontal, Plus, Upload } from 'lucide-preact';
import { useRef } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import type { EditorHandle } from '@/components/code-editor/code-editor';
import { ConfirmDialog, DANGER_KEY, Field, Modal } from '@/components/dialog';
import type { FileBundle } from '@/models/bundle-editor.model';
import type { Outcome } from '@/models/overlay-list.model';
import { cn } from '@/utilities/cn';
import { sizeText } from '../overlays.utils';

type FileDialog =
  | { kind: 'new' }
  | { kind: 'rename'; path: string }
  | { kind: 'delete'; path: string }
  | { kind: 'upload'; files: File[]; replaced: string[] }
  | { kind: 'restore'; path?: string }
  | null;

const ICON_BUTTON =
  'cursor-pointer rounded-theme-sm p-1 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-brand-500';

/** The entry first, the rest by path. */
const byPath = (entry: string) => (a: EditorFile, b: EditorFile) =>
  a.path === entry ? -1 : b.path === entry ? 1 : a.path.localeCompare(b.path);

interface FilesPanelProps {
  editor: FileBundle;
  /** The list's accessible name: `Overlay files`, `Style files`. */
  label: string;
  /** An example path in the New file dialog. */
  placeholder: string;
  /** The upload picker's file types, when the bundle takes only some. */
  accept?: string;
  /** Shown below the files, in the same scroll. */
  children?: ComponentChildren;
  /** The code editor, to forget a file's state when it changes underneath. */
  handle: { current: EditorHandle | null };
  /** A file was chosen: the page shows the editor. */
  onOpen: () => void;
}

/** A bundle's files: open, new, upload, rename, delete (Docs/Specs/stream-control-overlay-editor.md §2). */
export function FilesPanel({
  editor,
  label,
  placeholder,
  accept,
  handle,
  onOpen,
  children,
}: FilesPanelProps) {
  const dialog = useSignal<FileDialog>(null);
  const menu = useSignal<string | null>(null);
  const problem = useSignal<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const files = useComputed(() => [...editor.files.value].sort(byPath(editor.entry)));
  const unsaved = useComputed(() => new Set(editor.unsavedFiles.value));
  const open = dialog.value;
  const close = () => {
    dialog.value = null;
  };

  const upload = async (chosen: File[]) => {
    const outcome = await editor.upload(chosen);
    if (!outcome.ok) {
      problem.value = outcome.message;
      return outcome;
    }
    problem.value = null;
    for (const f of chosen) handle.current?.forget(f.name, editor.content(f.name));
    return outcome;
  };

  return (
    <section aria-label="Files" class="flex min-h-0 flex-col gap-2">
      {/* A viewer opens files but adds, uploads, renames and deletes none. */}
      {!editor.readOnly.value && (
        <div class="flex items-center justify-end gap-2">
          <span class="flex gap-1">
            <button
              type="button"
              aria-label="New file"
              title="New file"
              class={ICON_BUTTON}
              onClick={() => (dialog.value = { kind: 'new' })}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Upload files"
              title="Upload files"
              class={ICON_BUTTON}
              onClick={() => picker.current?.click()}
            >
              <Upload size={16} aria-hidden="true" />
            </button>
          </span>
          <input
            ref={picker}
            type="file"
            multiple
            accept={accept}
            class="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              // Renamed to what the server accepts, so the replace check and the list use the saved name.
              const chosen = [...(e.currentTarget.files ?? [])].map((f) =>
                f.name === uploadName(f.name)
                  ? f
                  : new File([f], uploadName(f.name), {
                      type: f.type,
                      lastModified: f.lastModified,
                    }),
              );
              e.currentTarget.value = '';
              if (chosen.length === 0) return;
              const replaced = chosen.map((f) => f.name).filter((name) => editor.file(name));
              if (replaced.length > 0) dialog.value = { kind: 'upload', files: chosen, replaced };
              else void upload(chosen);
            }}
          />
        </div>
      )}
      {problem.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {problem}
        </p>
      )}
      {editor.agentChanges.value.length > 0 && (
        <section
          aria-label="Agent changes"
          class="flex flex-col gap-1 border-b border-border pb-2 text-xs"
        >
          <p class="m-0 text-text-muted">An agent changed these since you last saved them.</p>
          <ul class="m-0 list-none p-0">
            {editor.agentChanges.value.map((c) => (
              <li key={c.path} class="flex items-center gap-2 py-0.5">
                <span class="min-w-0 flex-1 truncate">
                  {c.path}
                  {c.created && <span class="text-text-muted"> (added)</span>}
                </span>
                <button
                  type="button"
                  class={KEY}
                  aria-label={`${c.created ? 'Remove' : 'Restore'} ${c.path}`}
                  onClick={() => (dialog.value = { kind: 'restore', path: c.path })}
                >
                  {c.created ? 'Remove' : 'Restore'}
                </button>
              </li>
            ))}
          </ul>
          {editor.agentChanges.value.length > 1 && (
            <button type="button" class={KEY} onClick={() => (dialog.value = { kind: 'restore' })}>
              Restore all
            </button>
          )}
        </section>
      )}
      {/* One scroll for the files and whatever the page adds below them (the overlay editor's style assets). */}
      <div class="min-h-0 overflow-y-auto">
        <ul aria-label={label} class="m-0 list-none p-0">
          {files.value.map((f) => (
            <li key={f.path}>
              <div
                class={cn('flex items-center', editor.active.value === f.path && 'bg-brand-900')}
              >
                <button
                  type="button"
                  aria-current={editor.active.value === f.path ? 'true' : undefined}
                  class="flex min-w-0 flex-1 cursor-pointer items-baseline gap-2 px-2 py-1.5 text-left text-sm hover:bg-surface-alt"
                  onClick={() => {
                    editor.open(f.path);
                    onOpen();
                  }}
                >
                  <span class="min-w-0 flex-1 truncate">{f.path}</span>
                  {unsaved.value.has(f.path) && (
                    <span class="text-brand-500" aria-label="unsaved">
                      ●
                    </span>
                  )}
                  <span class="shrink-0 text-xs text-text-muted">
                    {f.etag ? sizeText(f.size) : 'new'}
                  </span>
                </button>
                {f.path !== editor.entry && !editor.readOnly.value && (
                  <button
                    type="button"
                    aria-label={`Actions for ${f.path}`}
                    aria-expanded={menu.value === f.path}
                    class={ICON_BUTTON}
                    onClick={() => (menu.value = menu.peek() === f.path ? null : f.path)}
                  >
                    <MoreHorizontal size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              {menu.value === f.path && (
                <div class="flex gap-2 px-2 pb-2">
                  <button
                    type="button"
                    class={KEY}
                    onClick={() => {
                      batch(() => {
                        menu.value = null;
                        dialog.value = { kind: 'rename', path: f.path };
                      });
                    }}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    class={DANGER_KEY}
                    onClick={() => {
                      batch(() => {
                        menu.value = null;
                        dialog.value = { kind: 'delete', path: f.path };
                      });
                    }}
                  >
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {children}
      </div>

      {open?.kind === 'new' && (
        <PathDialog
          title="New file"
          submitLabel="Add"
          placeholder={placeholder}
          hint="An unsaved file until you press Save."
          onClose={close}
          onSubmit={async (path) => {
            const outcome = editor.newFile(path);
            if (outcome.ok) {
              close();
              onOpen();
            }
            return outcome;
          }}
        />
      )}
      {open?.kind === 'rename' && (
        <PathDialog
          title={`Rename ${open.path}`}
          submitLabel="Rename"
          initial={open.path}
          onClose={close}
          onSubmit={async (to) => {
            const from = open.path;
            const outcome = await editor.rename(from, to);
            if (outcome.ok) {
              handle.current?.forget(from);
              close();
            }
            return outcome;
          }}
        />
      )}
      {open?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${open.path}`}
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          onClose={close}
          onConfirm={async () => {
            const path = open.path;
            const outcome = await editor.remove(path);
            if (outcome.ok) {
              handle.current?.forget(path);
              close();
            }
            return outcome;
          }}
        >
          Delete <strong>{open.path}</strong>?
          {unsaved.peek().has(open.path) ? ' Its unsaved changes will be lost too.' : ''} This
          cannot be undone.
        </ConfirmDialog>
      )}
      {open?.kind === 'restore' && (
        <ConfirmDialog
          title={open.path ? `Restore ${open.path}` : 'Restore all'}
          confirmLabel="Restore"
          pendingLabel="Restoring…"
          onClose={close}
          onConfirm={async () => {
            const outcome = await editor.restore(open.path);
            if (outcome.ok) {
              for (const path of outcome.value) {
                handle.current?.forget(path, editor.content(path));
              }
              close();
            }
            return outcome;
          }}
        >
          <strong>{open.path ?? 'Every file listed'}</strong> goes back to what was last saved by
          hand; a file the agent added is removed. It goes on air at once, and the agent’s version
          and any unsaved changes here are lost.
        </ConfirmDialog>
      )}
      {open?.kind === 'upload' && (
        <ConfirmDialog
          title="Replace files"
          confirmLabel="Upload"
          pendingLabel="Uploading…"
          onClose={close}
          onConfirm={async () => {
            const outcome = await upload(open.files);
            if (outcome.ok) close();
            return outcome;
          }}
        >
          Uploading replaces <strong>{open.replaced.join(', ')}</strong>.
          {open.replaced.some((p) => unsaved.peek().has(p))
            ? ' Their unsaved changes will be lost.'
            : ''}
        </ConfirmDialog>
      )}
    </section>
  );
}

interface PathDialogProps {
  title: string;
  submitLabel: string;
  initial?: string;
  hint?: string;
  placeholder?: string;
  onSubmit: (path: string) => Promise<Outcome<void>>;
  onClose: () => void;
}

/** One field, a file path, checked by the editor (which knows the server's rules). */
function PathDialog({
  title,
  submitLabel,
  initial,
  hint,
  placeholder,
  onSubmit,
  onClose,
}: PathDialogProps) {
  const path = useSignal(initial ?? '');
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        class="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          batch(() => {
            pending.value = true;
            error.value = null;
          });
          const outcome = await onSubmit(path.value.trim());
          batch(() => {
            pending.value = false;
            if (!outcome.ok) error.value = outcome.message;
          });
        }}
      >
        <Field label="Path">
          <input
            name="path"
            class={INPUT}
            value={path}
            spellcheck={false}
            placeholder={placeholder}
            onInput={(e) => (path.value = e.currentTarget.value)}
          />
        </Field>
        {hint && <p class="m-0 text-xs text-text-muted">{hint}</p>}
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
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
