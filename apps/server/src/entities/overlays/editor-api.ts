// Ported from apps/hub-server/src/overlays/editor-api.ts and the list loaders of src/pages/{overlays,styles}/list.server.ts
// (Docs/Specs/server-overlays-editor.md). The action envelope (run, str) and the runtime lookup (requireStore) are gone:
// errors are HTTPErrors, and the store comes from OverlayService.requireStore.
import { ENTRY_TEMPLATE, STYLE_ENTRY, kindOf } from './files.js';
import type { OverlayFile, OverlayMeta, OverlayStore, StyleMeta } from './store.js';
import type { RenderErrorInfo } from './render.js';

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

/** `GET /api/v1/overlays/:slug`. The hub's `ready` flag became a 503 from requireStore. */
export interface EditorData {
  meta: OverlayMeta;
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

/** `GET /api/v1/styles/:slug`. */
export interface StyleEditorData {
  meta: StyleMeta;
  files: EditorFile[];
  /** Overlays using the style first, then the rest. */
  overlays: PreviewTarget[];
}

/** Files as the editor sees them: text inline, the entry file first. */
export function toEditorFiles(files: Iterable<OverlayFile>, entry: string): EditorFile[] {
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

export interface OverlayListItem {
  slug: string;
  name: string;
  width: number | null;
  height: number | null;
  live: boolean;
  pollMs: number;
  updatedAt: number;
  files: number;
  styleSlug: string | null;
  styleName: string | null;
}

export function overlayListItems(store: OverlayStore): OverlayListItem[] {
  return store.list().map((m) => ({
    slug: m.slug,
    name: m.name,
    width: m.width,
    height: m.height,
    live: m.live,
    pollMs: m.pollMs,
    updatedAt: m.updatedAt,
    files: store.get(m.slug)?.files.size ?? 0,
    styleSlug: m.styleSlug,
    styleName: store.getStyle(m.styleSlug)?.meta.name ?? null,
  }));
}

export interface StyleListItem {
  slug: string;
  name: string;
  files: number;
  bytes: number;
  updatedAt: number;
  /** Overlays with this style attached. */
  usedBy: Array<{ slug: string; name: string }>;
}

export function styleListItems(store: OverlayStore): StyleListItem[] {
  return store.listStyles().map((m) => {
    const files = [...(store.getStyle(m.slug)?.files.values() ?? [])];
    return {
      slug: m.slug,
      name: m.name,
      files: files.length,
      bytes: files.reduce((n, f) => n + f.size, 0),
      updatedAt: m.updatedAt,
      usedBy: store.overlaysUsing(m.slug).map((o) => ({ slug: o.slug, name: o.name })),
    };
  });
}
