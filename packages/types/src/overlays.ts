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
