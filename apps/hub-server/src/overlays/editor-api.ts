import { OverlayError, isOverlayError, kindOf } from './files.js';
import type { OverlayStore, OverlayMeta } from './store.js';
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

export interface EditorData {
  ready: boolean;
  meta: OverlayMeta | null;
  files: EditorFile[];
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

export function editorFiles(store: OverlayStore, slug: string): EditorFile[] {
  return [...store.require(slug).files.values()]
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
    .sort((a, b) =>
      a.path === 'index.njk' ? -1 : b.path === 'index.njk' ? 1 : a.path.localeCompare(b.path),
    );
}
