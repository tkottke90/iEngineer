/** An overlay's settings, as the overlay editor API returns them (`Docs/Specs/server-overlays-editor.md`). */
export interface OverlayMeta {
  id: number;
  slug: string;
  name: string;
  width: number | null;
  height: number | null;
  pollMs: number;
  live: boolean;
  /** The attached shared style, or null. */
  styleSlug: string | null;
  createdAt: number;
  updatedAt: number;
}

/** One row of `GET /api/v1/overlays`. */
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

/** One overlay file as the editor sees it. */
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

/** Where a template failed to render. */
export interface RenderErrorInfo {
  message: string;
  file: string | null;
  line: number | null;
  column: number | null;
}

/** A preview session the editor's frame loads; `error` points at a template file/line. */
export interface PreviewResult {
  id: string;
  url: string;
  error: RenderErrorInfo | null;
}

/** A shared style an overlay can attach. */
export interface StyleOption {
  slug: string;
  name: string;
}

/** `GET /api/v1/overlays/:slug`. */
export interface EditorData {
  meta: OverlayMeta;
  files: EditorFile[];
  /** Styles that can be attached. */
  styles: StyleOption[];
}
