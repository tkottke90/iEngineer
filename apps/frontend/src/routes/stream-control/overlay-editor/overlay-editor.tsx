import { useComputed, useSignal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import type { EditorHandle } from '@/components/code-editor/code-editor';
import { ConfirmDialog, Modal } from '@/components/dialog';
import { OverlayEditor } from '@/models/overlay-editor.model';
import type { DataSource } from '@/services/overlays.service';
import { ENTRY } from '../overlays.utils';
import { StreamControlLayout } from '../stream-control';
import { EditorPanel, readSource, readView, type PanelView, type PendingInsert } from './editor-panel';
import { FieldsPanel } from './fields-panel';
import { MetricsPanel } from './metrics-panel';
import { ObsUrl } from './obs-url';
import { FilesPanel } from './files-panel';
import { SettingsPanel } from './settings-panel';
import { readSideTab, SideTabs, type SideTab } from './side-tabs';
import { UtilityPanel } from './utility-panel';
import { useOverlayData } from './use-overlay-data';
import { useLeaveGuard } from './use-leave-guard';
import { useSave, type SaveAction } from './use-save';

const LIST = '/stream-control/overlays';

/** `/stream-control/overlays/:slug`: one overlay's files, preview and settings (Docs/Specs/stream-control-overlay-editor.md). */
export function OverlayEditorPage() {
  const { params } = useRoute();
  const { route } = useLocation();
  const slug = params.slug ?? '';
  const editor = useMemo(() => new OverlayEditor(slug), [slug]);
  const handle = useRef<EditorHandle | null>(null);
  const view = useSignal<PanelView>(readView());
  const source = useSignal<DataSource>(readSource());
  const sideTab = useSignal<SideTab>(readSideTab());
  const pendingInsert = useSignal<PendingInsert | null>(null);
  const referencesShown = useComputed(
    () => editor.status.value === 'ready' && (sideTab.value === 'fields' || sideTab.value === 'metrics'),
  );
  const overlayData = useOverlayData(source, referencesShown);

  /** A Fields or Metrics snippet, or a Utility entry: into the open text file (the entry when none), at the cursor, in the editor. */
  const queueInsert = (next: PendingInsert) => {
    if (!editor.file(editor.active.peek())?.text) editor.open(ENTRY);
    view.value = 'editor';
    pendingInsert.value = next;
  };
  const insert = (text: string) => queueInsert({ kind: 'text', text });

  useEffect(() => {
    void editor.load();
  }, [editor]);

  const save = useSave(editor, (next) => route(`${LIST}/${next}`, true));
  const guard = useLeaveGuard(editor.unsavedCount, (href) => route(href));
  const status = editor.status.value;
  const name = editor.meta.value?.name ?? slug;

  const title = (
    <a href={LIST} class="truncate text-sm font-semibold text-text hover:text-brand-500">
      ‹ {name}
    </a>
  );

  return (
    <StreamControlLayout page="overlays" fill title={title} actions={
        status === 'ready' ? (
          <>
            {editor.meta.value && <ObsUrl slug={editor.meta.value.slug} />}
            <SaveBar editor={editor} save={save} />
          </>
        ) : null
      }>
      {status === 'loading' && <p class="m-0 text-sm text-text-muted">Loading {name}…</p>}
      {status === 'missing' && (
        <section class="ht-plate flex flex-col gap-2">
          <p class="m-0 text-sm">No overlay called {slug}.</p>
          <a href={LIST} class="text-sm text-brand-500 hover:underline">
            Back to the overlays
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
            <div class="ht-plate flex min-h-0 flex-col lg:flex-1">
              <SideTabs
                tab={sideTab}
                panels={{
                  files: <FilesPanel editor={editor} handle={handle} onOpen={() => (view.value = 'editor')} />,
                  fields: <FieldsPanel data={overlayData.data} state={overlayData.state} onInsert={insert} />,
                  metrics: <MetricsPanel data={overlayData.data} onInsert={insert} />,
                  utility: <UtilityPanel onInsert={(entry) => queueInsert({ kind: 'template', entry })} />,
                }}
              />
            </div>
            <div class="ht-plate lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              <SettingsPanel editor={editor} />
            </div>
          </div>
          {/* Below lg the editor comes first: it is what the page is for. min-w-0: a long line scrolls inside the
              editor instead of widening the panel past the window. */}
          <div class="ht-plate order-first flex h-[60dvh] min-h-0 min-w-0 flex-col lg:order-none lg:h-auto">
            <EditorPanel
              editor={editor}
              view={view}
              source={source}
              pendingInsert={pendingInsert}
              handle={handle}
              onSave={() => void save.run()}
              status={<SaveStatus editor={editor} save={save} />}
            />
          </div>
        </div>
      )}

      {save.conflicts.value && (
        <Modal title="Changed elsewhere" onClose={save.keepEditing}>
          <p class="mt-0 text-sm">
            <strong>{save.conflicts.value.join(', ')}</strong> {save.conflicts.value.length === 1 ? 'was' : 'were'} changed
            elsewhere since you opened {save.conflicts.value.length === 1 ? 'it' : 'them'}.
          </p>
          <div class="flex justify-end gap-2">
            <button type="button" class={KEY} autofocus onClick={save.keepEditing}>
              Keep editing
            </button>
            <button type="button" class={KEY} onClick={() => void save.overwrite()}>
              Overwrite
            </button>
          </div>
        </Modal>
      )}
      {guard.pending.value && (
        <ConfirmDialog
          title="Unsaved changes"
          confirmLabel="Leave"
          pendingLabel="Leaving…"
          cancelLabel="Stay"
          onClose={guard.stay}
          onConfirm={async () => {
            guard.leave();
            return { ok: true, value: undefined };
          }}
        >
          Leave without saving {editor.unsavedCount.value} {editor.unsavedCount.value === 1 ? 'change' : 'changes'}?
        </ConfirmDialog>
      )}
    </StreamControlLayout>
  );
}

function SaveBar({ editor, save }: { editor: OverlayEditor; save: SaveAction }) {
  return (
    <span class="flex min-w-0 items-center gap-3">
      {save.problem.value && (
        <span role="alert" class="max-w-[40ch] truncate text-xs text-danger-500" title={save.problem.value}>
          {save.problem}
        </span>
      )}
      <button
        type="button"
        class="ht-navkey cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
        disabled={editor.unsavedCount.value === 0 || save.saving.value}
        onClick={() => void save.run()}
      >
        {save.saving.value ? 'Saving…' : 'Save'}
      </button>
    </span>
  );
}

/** `Saved` after a save, else the unsaved count: at the end of the editor panel's header row. */
function SaveStatus({ editor, save }: { editor: OverlayEditor; save: SaveAction }) {
  const count = editor.unsavedCount.value;
  return (
    <span class="ml-auto shrink-0 text-xs text-text-muted" aria-live="polite">
      {save.saved.value ? 'Saved' : count > 0 ? `${count} unsaved ${count === 1 ? 'change' : 'changes'}` : ''}
    </span>
  );
}
