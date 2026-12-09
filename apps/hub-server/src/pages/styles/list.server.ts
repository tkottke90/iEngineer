import { defineAction, defineLoader } from 'hono-preact';
import { getRuntime } from '../../server/runtime.js';
import { requireStore, run, str, type EditorResult } from '../../overlays/editor-api.js';
import type { StyleMeta } from '../../overlays/store.js';

export interface StyleListItem {
  slug: string;
  name: string;
  files: number;
  bytes: number;
  updatedAt: number;
  /** Overlays with this style attached. */
  usedBy: Array<{ slug: string; name: string }>;
}

export interface StyleListData {
  ready: boolean;
  styles: StyleListItem[];
}

export const serverLoaders = {
  default: defineLoader<StyleListData>(async () => {
    const store = getRuntime()?.overlays;
    if (!store?.ready) return { ready: false, styles: [] };
    return {
      ready: true,
      styles: store.listStyles().map((m) => {
        const files = [...(store.getStyle(m.slug)?.files.values() ?? [])];
        return {
          slug: m.slug,
          name: m.name,
          files: files.length,
          bytes: files.reduce((n, f) => n + f.size, 0),
          updatedAt: m.updatedAt,
          usedBy: store.overlaysUsing(m.slug).map((o) => ({ slug: o.slug, name: o.name })),
        };
      }),
    };
  }),
};

export const serverActions = {
  createStyle: defineAction<{ slug: string; name: string }, EditorResult<StyleMeta>>(
    async (_ctx, p) =>
      run(() =>
        requireStore().createStyle({ slug: str(p?.slug, 'slug'), name: str(p?.name, 'name') }),
      ),
  ),
  duplicateStyle: defineAction<
    { slug: string; newSlug: string; newName: string },
    EditorResult<StyleMeta>
  >(async (_ctx, p) =>
    run(() =>
      requireStore().duplicateStyle(
        str(p?.slug, 'slug'),
        str(p?.newSlug, 'newSlug'),
        str(p?.newName, 'newName'),
      ),
    ),
  ),
  deleteStyle: defineAction<{ slug: string }, EditorResult<true>>(async (_ctx, p) =>
    run(async () => {
      await requireStore().deleteStyle(str(p?.slug, 'slug'));
      return true as const;
    }),
  ),
};
