import { useComputed, useSignal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import type { EditorHandle } from '@/components/code-editor/code-editor';
import { OverlayEditor } from '@/models/overlay-editor.model';
import { attempt } from '@/models/overlay-list.model';
import { duplicateOverlay, type DataSource } from '@/services/overlays.service';
import { ENTRY } from '../overlays.utils';
import { StreamControlLayout } from '../stream-control';
import {
  EditorPanel,
  readSource,
  readView,
  type PanelView,
  type PendingInsert,
} from './editor-panel';
import { FieldsPanel } from './fields-panel';
import { MetricsPanel } from './metrics-panel';
import { ObsUrl } from './obs-url';
import { SettingsPanel } from './settings-panel';
import { StyleAssets } from './style-assets';
import { readSideTab, SideTabs, type SideTab } from './side-tabs';
import { UtilityPanel } from './utility-panel';
import { useOverlayData } from './use-overlay-data';
import { FilesPanel } from '../bundle-editor/files-panel';
import { ConflictDialog, LeaveDialog, SaveBar, SaveStatus } from '../bundle-editor/save-bar';
import { useLeaveGuard } from '../bundle-editor/use-leave-guard';
import { useSave } from '../bundle-editor/use-save';
import { ShareDialog } from '../bundle-editor/share-dialog';
import { CopyDialog, SharedNote } from '../bundle-editor/shared-note';

const LIST = '/stream-control/overlays';

/**
 * `/stream-control/overlays/:owner/:slug`: one overlay's files, preview and settings
 * (Docs/Specs/stream-control-overlay-editor.md, Docs/Specs/overlay-public-urls.md).
 */
export function OverlayEditorPage() {
  const { params } = useRoute();
  const { route } = useLocation();
  const slug = params.slug ?? '';
  const path = `${params.owner ?? ''}/${slug}`;
  const editor = useMemo(() => new OverlayEditor(path), [path]);
  const handle = useRef<EditorHandle | null>(null);
  const view = useSignal<PanelView>(readView());
  const source = useSignal<DataSource>(readSource());
  const sideTab = useSignal<SideTab>(readSideTab());
  const pendingInsert = useSignal<PendingInsert | null>(null);
  const sharing = useSignal(false);
  const copying = useSignal(false);
  const referencesShown = useComputed(
    () =>
      editor.status.value === 'ready' &&
      (sideTab.value === 'fields' || sideTab.value === 'metrics'),
  );
  const overlayData = useOverlayData(source, referencesShown, undefined, path);

  /** A Fields or Metrics snippet, or a Utility entry: into the open text file (the entry when none), at the cursor, in the editor. */
  const queueInsert = (next: PendingInsert) => {
    // A viewer's references are to read: nothing goes into a read-only file.
    if (editor.readOnly.peek()) return;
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
  const meta = editor.meta.value;
  const name = meta?.name ?? slug;
  const readOnly = editor.readOnly.value;

  const title = (
    <a href={LIST} class="truncate text-sm font-semibold text-text hover:text-brand-500">
      ‹ {name}
    </a>
  );

  return (
    <StreamControlLayout
      page="overlays"
      fill
      title={title}
      actions={
        status === 'ready' ? (
          <>
            {meta && <ObsUrl path={meta.path} />}
            {!readOnly && (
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
            )}
          </>
        ) : null
      }
    >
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
            {readOnly && (
              <SharedNote owner={meta?.owner ?? null} onCopy={() => (copying.value = true)} />
            )}
            <div class="ht-plate flex min-h-0 flex-col lg:flex-1">
              <SideTabs
                tab={sideTab}
                panels={{
                  files: (
                    <FilesPanel
                      editor={editor}
                      label="Overlay files"
                      placeholder="partials/header.njk"
                      handle={handle}
                      onOpen={() => (view.value = 'editor')}
                    >
                      <StyleAssets editor={editor} onInsert={insert} />
                    </FilesPanel>
                  ),
                  fields: (
                    <FieldsPanel
                      data={overlayData.data}
                      state={overlayData.state}
                      onInsert={insert}
                      path={path}
                    />
                  ),
                  metrics: <MetricsPanel data={overlayData.data} onInsert={insert} />,
                  utility: (
                    <UtilityPanel onInsert={(entry) => queueInsert({ kind: 'template', entry })} />
                  ),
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
          noun="overlay"
          name={meta.name}
          slug={meta.slug}
          copy={(v) => attempt(() => duplicateOverlay(meta.path, v))}
          onCopied={(copy) => route(`${LIST}/${copy}`)}
          onClose={() => (copying.value = false)}
        />
      )}
    </StreamControlLayout>
  );
}
