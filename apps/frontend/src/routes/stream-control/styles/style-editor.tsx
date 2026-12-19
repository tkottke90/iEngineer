import { useSignal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import type { EditorHandle } from '@/components/code-editor/code-editor';
import { attempt } from '@/models/overlay-list.model';
import { StyleEditor } from '@/models/style-editor.model';
import { duplicateStyle } from '@/services/styles.service';
import { ShareDialog } from '../bundle-editor/share-dialog';
import { CopyDialog, SharedNote } from '../bundle-editor/shared-note';
import { FilesPanel } from '../bundle-editor/files-panel';
import { ConflictDialog, LeaveDialog, SaveBar, SaveStatus } from '../bundle-editor/save-bar';
import { useLeaveGuard } from '../bundle-editor/use-leave-guard';
import { useSave } from '../bundle-editor/use-save';
import { STYLE_KINDS } from '../overlays.utils';
import { StreamControlLayout } from '../stream-control';
import { StyleEditorPanel } from './style-editor-panel';
import { StyleSettingsPanel } from './style-settings-panel';
import { STYLES, styleEditorPath } from './styles';

const ACCEPT = [...STYLE_KINDS.text, ...STYLE_KINDS.binary].map((k) => `.${k}`).join(',');

/** `/stream-control/styles/:owner/:slug`: one style's files and settings (Docs/Specs/stream-control-styles.md §2). */
export function StyleEditorPage() {
  const { params } = useRoute();
  const { route } = useLocation();
  const slug = params.slug ?? '';
  const path = `${params.owner ?? ''}/${slug}`;
  const editor = useMemo(() => new StyleEditor(path), [path]);
  const handle = useRef<EditorHandle | null>(null);
  const sharing = useSignal(false);
  const copying = useSignal(false);

  useEffect(() => {
    void editor.load();
  }, [editor]);

  const save = useSave(editor, (next) => route(styleEditorPath(next), true));
  const guard = useLeaveGuard(editor.unsavedCount, (href) => route(href));
  const status = editor.status.value;
  const meta = editor.meta.value;
  const name = meta?.name ?? slug;
  const readOnly = editor.readOnly.value;

  const title = (
    <a href={STYLES} class="truncate text-sm font-semibold text-text hover:text-brand-500">
      ‹ {name}
    </a>
  );

  return (
    <StreamControlLayout
      page="styles"
      fill
      title={title}
      actions={
        status === 'ready' && !readOnly ? (
          <>
            <button
              type="button"
              class="ht-navkey cursor-pointer"
              onClick={() => (sharing.value = true)}
            >
              Share
            </button>
            <SaveBar editor={editor} save={save} />
          </>
        ) : null
      }
    >
      {status === 'loading' && <p class="m-0 text-sm text-text-muted">Loading {name}…</p>}
      {status === 'missing' && (
        <section class="ht-plate flex flex-col gap-2">
          <p class="m-0 text-sm">No style with that slug.</p>
          <a href={STYLES} class="text-sm text-brand-500 hover:underline">
            Back to the styles
          </a>
        </section>
      )}
      {status === 'error' && (
        <p role="alert" class="m-0 flex items-center gap-3 text-sm text-danger-500">
          {editor.error}
          <button type="button" class={KEY} onClick={() => void editor.load()}>
            Retry
          </button>
        </p>
      )}
      {status === 'ready' && (
        <div class="flex flex-col gap-4 lg:grid lg:h-full lg:min-h-0 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-6">
          <div class="flex flex-col gap-4 lg:min-h-0">
            {readOnly && (
              <SharedNote owner={meta?.owner ?? null} onCopy={() => (copying.value = true)} />
            )}
            <div class="ht-plate flex min-h-0 flex-col gap-2 lg:flex-1">
              <h2 class="ht-plate-title">Files</h2>
              <FilesPanel
                editor={editor}
                label="Style files"
                placeholder="fonts.css"
                accept={ACCEPT}
                handle={handle}
                onOpen={() => undefined}
              />
            </div>
            <div class="ht-plate lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              <StyleSettingsPanel editor={editor} />
            </div>
          </div>
          {/* Below lg the editor comes first; min-w-0 keeps a long line scrolling inside it. */}
          <div class="ht-plate order-first flex h-[60dvh] min-h-0 min-w-0 flex-col lg:order-none lg:h-auto">
            <StyleEditorPanel
              editor={editor}
              handle={handle}
              onSave={() => void save.run()}
              status={<SaveStatus editor={editor} save={save} />}
            />
          </div>
        </div>
      )}

      <ConflictDialog save={save} />
      <LeaveDialog editor={editor} guard={guard} />
      {sharing.value && meta && (
        <ShareDialog
          name={meta.name}
          current={() => Promise.resolve(editor.meta.peek()?.viewers ?? { users: [], groups: [] })}
          save={(viewers) => editor.share(viewers)}
          onClose={() => (sharing.value = false)}
        />
      )}
      {copying.value && meta && (
        <CopyDialog
          noun="style"
          name={meta.name}
          slug={meta.slug}
          copy={(v) => attempt(() => duplicateStyle(meta.path, v), 'style')}
          onCopied={(copy) => route(styleEditorPath(copy))}
          onClose={() => (copying.value = false)}
        />
      )}
    </StreamControlLayout>
  );
}
