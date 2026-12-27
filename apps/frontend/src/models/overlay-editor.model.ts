import type { EditorData, OverlayMeta, StyleOption } from '@iracing-engineer/types';
import { computed, type ReadonlySignal } from '@preact/signals';
import {
  MAX_HEIGHT,
  MAX_WIDTH,
  SLUG_RE,
  ENTRY,
  filePathProblem,
  starterContent,
} from '@/routes/stream-control/overlays.utils';
import {
  deleteFile,
  getOverlay,
  overlayFileUrl,
  renameFile,
  saveFile,
  setOverlayViewers,
  updateSettings,
  uploadFiles,
  getAgentChanges,
  restoreFiles,
  type SettingsPatch,
} from '@/services/overlays.service';
import { BundleEditor, type BundleKind } from './bundle-editor.model';

export type { EditorStatus, SaveResult } from './bundle-editor.model';

/** The settings as the form holds them: numbers as typed, so a half-typed value is not lost. */
export interface SettingsDraft {
  name: string;
  slug: string;
  width: string;
  height: string;
  pollMs: string;
  live: boolean;
  stylePath: string | null;
}

export interface EditorApi {
  getOverlay: typeof getOverlay;
  saveFile: typeof saveFile;
  renameFile: typeof renameFile;
  deleteFile: typeof deleteFile;
  uploadFiles: typeof uploadFiles;
  getAgentChanges: typeof getAgentChanges;
  restoreFiles: typeof restoreFiles;
  updateSettings: typeof updateSettings;
  setOverlayViewers: typeof setOverlayViewers;
}

const SERVICE: EditorApi = {
  getOverlay,
  saveFile,
  renameFile,
  deleteFile,
  getAgentChanges,
  restoreFiles,
  uploadFiles,
  updateSettings,
  setOverlayViewers,
};

const MIN_POLL_MS = 250;

export function draftOf(meta: OverlayMeta): SettingsDraft {
  return {
    name: meta.name,
    slug: meta.slug,
    width: meta.width === null ? '' : String(meta.width),
    height: meta.height === null ? '' : String(meta.height),
    pollMs: String(meta.pollMs),
    live: meta.live,
    stylePath: meta.stylePath,
  };
}

const sizeOf = (text: string): number | null => (text.trim() ? Number(text) : null);

/** The draft's fields that differ from the saved settings, as the PATCH body. */
export function settingsPatch(meta: OverlayMeta, draft: SettingsDraft): SettingsPatch {
  const patch: SettingsPatch = {};
  if (draft.name.trim() !== meta.name) patch.name = draft.name.trim();
  if (draft.slug !== meta.slug) patch.slug = draft.slug;
  if (sizeOf(draft.width) !== meta.width) patch.width = sizeOf(draft.width);
  if (sizeOf(draft.height) !== meta.height) patch.height = sizeOf(draft.height);
  if (Number(draft.pollMs) !== meta.pollMs) patch.pollMs = Number(draft.pollMs);
  if (draft.live !== meta.live) patch.live = draft.live;
  if (draft.stylePath !== meta.stylePath) patch.stylePath = draft.stylePath;
  return patch;
}

/** Why the settings cannot be saved, or null. */
export function settingsProblem(draft: SettingsDraft): string | null {
  if (!draft.name.trim()) return 'Give the overlay a name';
  if (!SLUG_RE.test(draft.slug))
    return 'Slug: lowercase letters, digits and -, not starting with -';
  for (const [label, text, max] of [
    ['Width', draft.width, MAX_WIDTH],
    ['Height', draft.height, MAX_HEIGHT],
  ] as const) {
    const n = sizeOf(text);
    if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= max))
      return `${label}: a whole number from 1 to ${max}`;
  }
  const poll = Number(draft.pollMs);
  if (!Number.isInteger(poll) || poll < MIN_POLL_MS)
    return `Poll interval: a whole number of ms, at least ${MIN_POLL_MS}`;
  return null;
}

/** An overlay as a bundle: `index.njk` first, the overlay file types, its settings; files shown through the API. */
export function overlayKind(
  api: EditorApi,
): BundleKind<OverlayMeta, SettingsDraft, SettingsPatch, EditorData> {
  return {
    noun: 'overlay',
    entry: ENTRY,
    fileProblem: (path, text) => filePathProblem(path, text),
    starter: starterContent,
    fileUrl: overlayFileUrl,
    load: (path) => api.getOverlay(path),
    saveFile: (path, file, save) => api.saveFile(path, file, save),
    renameFile: (path, from, to) => api.renameFile(path, from, to),
    deleteFile: (path, file) => api.deleteFile(path, file),
    uploadFiles: (path, files) => api.uploadFiles(path, files),
    agentChanges: (path) => api.getAgentChanges(path),
    restore: (path, file) => api.restoreFiles(path, file),
    updateSettings: (path, patch) => api.updateSettings(path, patch),
    setViewers: (path, viewers) => api.setOverlayViewers(path, viewers),
    draftOf,
    patchOf: settingsPatch,
    problemOf: settingsProblem,
    pathOf: (meta) => meta.path,
  };
}

/** One overlay in the editor: its files, unsaved edits, settings, and Save (Docs/Specs/stream-control-overlay-editor.md). */
export class OverlayEditor extends BundleEditor<
  OverlayMeta,
  SettingsDraft,
  SettingsPatch,
  EditorData
> {
  /** The styles the overlay can attach. */
  readonly styles: ReadonlySignal<StyleOption[]> = computed(() => this.loaded.value?.styles ?? []);

  constructor(path: string, api: EditorApi = SERVICE) {
    super(path, overlayKind(api));
  }
}
