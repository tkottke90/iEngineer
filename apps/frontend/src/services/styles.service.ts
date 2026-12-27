import type {
  EditorFile,
  StyleEditorData,
  StyleListItem,
  StyleMeta,
  AgentChange,
  Restored,
} from '@iracing-engineer/types';
import { apiUpload } from './api';
import {
  bundlePaths,
  request,
  type FileSave,
  type Requester,
  type Uploader,
  type ViewerSet,
} from './overlays.service';

// The style editor API (Docs/Specs/overlay-styles.md; apps/server/src/handlers/overlay-editor.ts createStyleEditorRouter),
// for Stream Control's Styles pages (Docs/Specs/stream-control-styles.md).

const BASE = '/api/v1/styles';
const { bundle: stylePath, file: filePath, raw: rawPath } = bundlePaths(BASE);

/** Where the editor loads a style's saved file (an image, a font). */
export const styleFileUrl = rawPath;

export interface NewStyle {
  slug: string;
  name: string;
}

export interface StylePatch {
  name?: string;
  slug?: string;
}

export async function listStyles(send: Requester = request): Promise<StyleListItem[]> {
  return (await send<{ styles: StyleListItem[] }>('GET', BASE)).styles;
}

/** Creates a style with a starter `style.css`. */
export function createStyle(input: NewStyle, send: Requester = request): Promise<StyleMeta> {
  return send<StyleMeta>('POST', BASE, input);
}

/** Copies a style and all its files under a new slug and name. */
export function duplicateStyle(
  slug: string,
  copy: { newSlug: string; newName: string },
  send: Requester = request,
): Promise<StyleMeta> {
  return send<StyleMeta>('POST', `${stylePath(slug)}/duplicate`, copy);
}

/** Deletes a style and its files; refused (`in_use`) while an overlay has it attached. */
export async function deleteStyle(slug: string, send: Requester = request): Promise<void> {
  await send<void>('DELETE', stylePath(slug));
}

/** Replaces who a style is shared with (the owner only); answers the style. */
export function setStyleViewers(
  slug: string,
  viewers: ViewerSet,
  send: Requester = request,
): Promise<StyleMeta> {
  return send<StyleMeta>('PUT', `${stylePath(slug)}/viewers`, viewers);
}

/** A style with its files and the overlays (those using it first). */
export function getStyle(slug: string, send: Requester = request): Promise<StyleEditorData> {
  return send<StyleEditorData>('GET', stylePath(slug));
}

/** Renames a style or changes its slug. */
export function updateStyle(
  slug: string,
  patch: StylePatch,
  send: Requester = request,
): Promise<StyleMeta> {
  return send<StyleMeta>('PATCH', stylePath(slug), patch);
}

export function saveStyleFile(
  slug: string,
  path: string,
  save: FileSave,
  send: Requester = request,
): Promise<EditorFile> {
  return send<EditorFile>('PUT', filePath(slug, path), save);
}

/** Renames a file; answers the style's files. */
export function renameStyleFile(
  slug: string,
  from: string,
  to: string,
  send: Requester = request,
): Promise<EditorFile[]> {
  return send<EditorFile[]>('PATCH', filePath(slug, from), { to });
}

/** Deletes a file; answers the style's files. */
export function deleteStyleFile(
  slug: string,
  path: string,
  send: Requester = request,
): Promise<EditorFile[]> {
  return send<EditorFile[]>('DELETE', filePath(slug, path));
}

/** Uploads files (same-named files are replaced), optionally into a folder. */
export function uploadStyleFiles(
  slug: string,
  files: File[],
  dir?: string,
  upload: Uploader = apiUpload,
): Promise<{ saved: { path: string; size: number; etag: string }[] }> {
  const form = new FormData();
  for (const file of files) form.append('file', file, file.name);
  if (dir) form.append('dir', dir);
  return upload(`${stylePath(slug)}/files`, form);
}

/** The files an agent changed that can still be restored (the owner only). */
export async function getStyleAgentChanges(
  slug: string,
  send: Requester = request,
): Promise<AgentChange[]> {
  return (await send<{ changes: AgentChange[] }>('GET', `${stylePath(slug)}/backups`)).changes;
}

/** Puts back what was last saved by hand: one file, or every file an agent changed. */
export function restoreStyleFiles(
  slug: string,
  path?: string,
  send: Requester = request,
): Promise<Restored<EditorFile>> {
  return send<Restored<EditorFile>>('POST', `${stylePath(slug)}/restore`, path ? { path } : {});
}
