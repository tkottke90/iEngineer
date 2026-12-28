import type { StyleEditorData, StyleMeta } from '@iracing-engineer/types';
import { computed, type ReadonlySignal } from '@preact/signals';
import {
  filePathProblem,
  SLUG_RE,
  STYLE_ENTRY,
  STYLE_KINDS,
} from '@/routes/stream-control/overlays.utils';
import {
  deleteStyleFile,
  getStyle,
  renameStyleFile,
  saveStyleFile,
  updateStyle,
  setStyleViewers,
  styleFileUrl,
  uploadStyleFiles,
  getStyleAgentChanges,
  restoreStyleFiles,
  type StylePatch,
} from '@/services/styles.service';
import { BundleEditor, type BundleKind } from './bundle-editor.model';

/** A style's settings as the form holds them. */
export interface StyleDraft {
  name: string;
  slug: string;
}

export interface StyleEditorApi {
  getStyle: typeof getStyle;
  saveStyleFile: typeof saveStyleFile;
  renameStyleFile: typeof renameStyleFile;
  deleteStyleFile: typeof deleteStyleFile;
  uploadStyleFiles: typeof uploadStyleFiles;
  getStyleAgentChanges: typeof getStyleAgentChanges;
  restoreStyleFiles: typeof restoreStyleFiles;
  updateStyle: typeof updateStyle;
  setStyleViewers: typeof setStyleViewers;
}

const SERVICE: StyleEditorApi = {
  getStyle,
  saveStyleFile,
  renameStyleFile,
  deleteStyleFile,
  uploadStyleFiles,
  getStyleAgentChanges,
  restoreStyleFiles,
  updateStyle,
  setStyleViewers,
};

export const styleDraftOf = (meta: StyleMeta): StyleDraft => ({ name: meta.name, slug: meta.slug });

/** The draft's fields that differ from the saved settings, as the PATCH body. */
export function stylePatch(meta: StyleMeta, draft: StyleDraft): StylePatch {
  const patch: StylePatch = {};
  if (draft.name.trim() !== meta.name) patch.name = draft.name.trim();
  if (draft.slug !== meta.slug) patch.slug = draft.slug;
  return patch;
}

/** Why the settings cannot be saved, or null. */
export function styleProblem(draft: StyleDraft): string | null {
  if (!draft.name.trim()) return 'Give the style a name';
  if (!SLUG_RE.test(draft.slug))
    return 'Slug: lowercase letters, digits and -, not starting with -';
  return null;
}

/** A style as a bundle: `style.css` first, CSS and assets only; files shown through the API. */
export function styleKind(
  api: StyleEditorApi,
): BundleKind<StyleMeta, StyleDraft, StylePatch, StyleEditorData> {
  return {
    noun: 'style',
    entry: STYLE_ENTRY,
    fileProblem: (path, text) => filePathProblem(path, text, STYLE_KINDS),
    starter: () => '',
    fileUrl: styleFileUrl,
    load: (path) => api.getStyle(path),
    saveFile: (path, file, save) => api.saveStyleFile(path, file, save),
    renameFile: (path, from, to) => api.renameStyleFile(path, from, to),
    deleteFile: (path, file) => api.deleteStyleFile(path, file),
    uploadFiles: (path, files) => api.uploadStyleFiles(path, files),
    agentChanges: (path) => api.getStyleAgentChanges(path),
    restore: (path, file) => api.restoreStyleFiles(path, file),
    updateSettings: (path, patch) => api.updateStyle(path, patch),
    setViewers: (path, viewers) => api.setStyleViewers(path, viewers),
    draftOf: styleDraftOf,
    patchOf: stylePatch,
    problemOf: styleProblem,
    pathOf: (meta) => meta.path,
  };
}

/** One style in the editor: its files, unsaved edits, name and slug, and Save (Docs/Specs/stream-control-styles.md §2). */
export class StyleEditor extends BundleEditor<StyleMeta, StyleDraft, StylePatch, StyleEditorData> {
  /** The overlays with this style attached. */
  readonly usedBy: ReadonlySignal<{ path: string; name: string }[]> = computed(() =>
    (this.loaded.value?.overlays ?? [])
      .filter((o) => o.attached)
      .map(({ path, name }) => ({ path, name })),
  );

  constructor(path: string, api: StyleEditorApi = SERVICE) {
    super(path, styleKind(api));
  }
}
