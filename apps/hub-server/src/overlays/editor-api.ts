import { ENTRY_TEMPLATE, OverlayError, STYLE_ENTRY, isOverlayError, kindOf } from './files.js';
import type { OverlayFile, OverlayMeta, OverlayStore, StyleMeta } from './store.js';
import type { RenderErrorInfo } from './render.js';
import { getRuntime } from '../server/runtime.js';

/** Uniform result for editor actions: failures carry a code the UI can act on. */
export type EditorResult<T> = { ok: true; data: T } | { ok: false; code: string; error: string };

export interface EditorFile {
  path: string;
  contentType: string;
  size: number;
  etag: string;
  text: boolean;
  /** UTF-8 content for text files; null for binary files. */
  content: string | null;
  updatedAt: number;
}

/** A preview session the editor's frame loads; `error` points at a template file/line. */
export interface PreviewResult {
  id: string;
  url: string;
  error: RenderErrorInfo | null;
}

export interface StyleOption {
  slug: string;
  name: string;
}

export interface EditorData {
  ready: boolean;
  meta: OverlayMeta | null;
  files: EditorFile[];
  /** Styles that can be attached. */
  styles: StyleOption[];
}

/** An overlay the style editor can preview a style with. */
export interface PreviewTarget {
  slug: string;
  name: string;
  width: number | null;
  height: number | null;
  /** This overlay has the style attached. */
  attached: boolean;
}

export interface StyleEditorData {
  ready: boolean;
  meta: StyleMeta | null;
  files: EditorFile[];
  /** Overlays using the style first, then the rest. */
  overlays: PreviewTarget[];
}

export function requireStore(): OverlayStore {
  const store = getRuntime()?.overlays;
  if (!store?.ready) {
    throw new OverlayError('unavailable', 'Overlay storage is not available (is PostgreSQL up?)');
  }
  return store;
}

/** Run an editor operation, mapping OverlayError to `{ ok: false }`. */
export async function run<T>(fn: () => Promise<T> | T): Promise<EditorResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (isOverlayError(err)) return { ok: false, code: err.code, error: err.message };
    throw err;
  }
}

export function str(v: unknown, field: string): string {
  if (typeof v !== 'string') throw new OverlayError('invalid', `${field} is required`);
  return v;
}

/** Files as the editor sees them: text inline, the entry file first. */
function toEditorFiles(files: Iterable<OverlayFile>, entry: string): EditorFile[] {
  return [...files]
    .map((f) => {
      const text = kindOf(f.path)?.text ?? false;
      return {
        path: f.path,
        contentType: f.contentType,
        size: f.size,
        etag: f.etag,
        text,
        content: text ? f.content.toString('utf8') : null,
        updatedAt: f.updatedAt,
      };
    })
    .sort((a, b) => (a.path === entry ? -1 : b.path === entry ? 1 : a.path.localeCompare(b.path)));
}

export function editorFiles(store: OverlayStore, slug: string): EditorFile[] {
  return toEditorFiles(store.require(slug).files.values(), ENTRY_TEMPLATE);
}

export function styleFiles(store: OverlayStore, slug: string): EditorFile[] {
  return toEditorFiles(store.requireStyle(slug).files.values(), STYLE_ENTRY);
}

export function styleOptions(store: OverlayStore): StyleOption[] {
  return store.listStyles().map((s) => ({ slug: s.slug, name: s.name }));
}

export function previewTargets(store: OverlayStore, styleSlug: string): PreviewTarget[] {
  return store
    .list()
    .map((m) => ({
      slug: m.slug,
      name: m.name,
      width: m.width,
      height: m.height,
      attached: m.styleSlug === styleSlug,
    }))
    .sort((a, b) => Number(b.attached) - Number(a.attached));
}
