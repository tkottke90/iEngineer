import { defineAction, defineLoader } from 'hono-preact';
import { getRuntime } from '../../server/runtime.js';
import { requireStore, run, str, type EditorResult } from '../../overlays/editor-api.js';
import type { OverlayMeta } from '../../overlays/store.js';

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

export interface OverlayListData {
  ready: boolean;
  overlays: OverlayListItem[];
}

export const serverLoaders = {
  default: defineLoader<OverlayListData>(async () => {
    const store = getRuntime()?.overlays;
    if (!store?.ready) return { ready: false, overlays: [] };
    return {
      ready: true,
      overlays: store.list().map((m) => ({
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
      })),
    };
  }),
};

export const serverActions = {
  createOverlay: defineAction<
    { slug: string; name: string; width?: number | null; height?: number | null },
    EditorResult<OverlayMeta>
  >(async (_ctx, p) =>
    run(() =>
      requireStore().create({
        slug: str(p?.slug, 'slug'),
        name: str(p?.name, 'name'),
        width: p?.width ?? null,
        height: p?.height ?? null,
      }),
    ),
  ),
  duplicateOverlay: defineAction<
    { slug: string; newSlug: string; newName: string },
    EditorResult<OverlayMeta>
  >(async (_ctx, p) =>
    run(() =>
      requireStore().duplicate(
        str(p?.slug, 'slug'),
        str(p?.newSlug, 'newSlug'),
        str(p?.newName, 'newName'),
      ),
    ),
  ),
  deleteOverlay: defineAction<{ slug: string }, EditorResult<true>>(async (_ctx, p) =>
    run(async () => {
      await requireStore().delete(str(p?.slug, 'slug'));
      return true as const;
    }),
  ),
};
