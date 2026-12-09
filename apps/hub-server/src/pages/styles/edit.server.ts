import { defineAction, defineLoader } from 'hono-preact';
import {
  previewTargets,
  requireStore,
  run,
  str,
  styleFiles,
  type EditorFile,
  type EditorResult,
  type PreviewResult,
  type StyleEditorData,
} from '../../overlays/editor-api.js';
import type { StyleMeta } from '../../overlays/store.js';
import { getPreviewStore, servedFromPreview } from '../../overlays/previews.js';
import { getOverlayRenderer, isRenderError, type RenderErrorInfo } from '../../overlays/render.js';
import { sampleContext } from '../../overlays/sample.js';
import { getRuntime } from '../../server/runtime.js';

export const serverLoaders = {
  default: defineLoader<StyleEditorData>(async (ctx) => {
    const slug = String(ctx.location.pathParams.slug ?? '');
    const store = getRuntime()?.overlays;
    if (!store?.ready) return { ready: false, meta: null, files: [], overlays: [] };
    const style = store.getStyle(slug);
    return style
      ? {
          ready: true,
          meta: style.meta,
          files: styleFiles(store, slug),
          overlays: previewTargets(store, slug),
        }
      : { ready: true, meta: null, files: [], overlays: [] };
  }),
};

interface SavePayload {
  slug: string;
  path: string;
  content: string;
  /** Last etag the editor saw; null for a new file. */
  expectedEtag: string | null;
  /** Overwrite even if the file changed elsewhere (after the user confirms). */
  force?: boolean;
}

export const serverActions = {
  saveFile: defineAction<SavePayload, EditorResult<EditorFile>>(async (_ctx, p) =>
    run(async () => {
      const store = requireStore();
      const slug = str(p?.slug, 'slug');
      const path = str(p?.path, 'path');
      await store.saveStyleFile(
        slug,
        path,
        Buffer.from(str(p?.content, 'content')),
        p?.force ? undefined : (p?.expectedEtag ?? null),
      );
      return styleFiles(store, slug).find((f) => f.path === path)!;
    }),
  ),
  listFiles: defineAction<{ slug: string }, EditorResult<EditorFile[]>>(async (_ctx, p) =>
    run(() => styleFiles(requireStore(), str(p?.slug, 'slug'))),
  ),
  renameFile: defineAction<{ slug: string; from: string; to: string }, EditorResult<EditorFile[]>>(
    async (_ctx, p) =>
      run(async () => {
        const store = requireStore();
        await store.renameStyleFile(str(p?.slug, 'slug'), str(p?.from, 'from'), str(p?.to, 'to'));
        return styleFiles(store, p.slug);
      }),
  ),
  deleteFile: defineAction<{ slug: string; path: string }, EditorResult<EditorFile[]>>(
    async (_ctx, p) =>
      run(async () => {
        const store = requireStore();
        await store.deleteStyleFile(str(p?.slug, 'slug'), str(p?.path, 'path'));
        return styleFiles(store, p.slug);
      }),
  ),
  updateStyle: defineAction<
    { slug: string; patch: { slug?: string; name?: string } },
    EditorResult<StyleMeta>
  >(async (_ctx, p) => run(() => requireStore().updateStyle(str(p?.slug, 'slug'), p?.patch ?? {}))),
  deleteStyle: defineAction<{ slug: string }, EditorResult<true>>(async (_ctx, p) =>
    run(async () => {
      await requireStore().deleteStyle(str(p?.slug, 'slug'));
      return true as const;
    }),
  ),
  /**
   * Preview the style's unsaved buffers on an overlay, in place of that
   * overlay's own style. `error` is a template error in the overlay itself.
   */
  previewStyle: defineAction<
    { style: string; overlay: string; buffers: Record<string, string>; previewId?: string },
    EditorResult<PreviewResult>
  >(async (_ctx, p) =>
    run(async () => {
      const store = requireStore();
      const style = store.requireStyle(str(p?.style, 'style'));
      const bundle = store.require(str(p?.overlay, 'overlay'));
      const session = getPreviewStore().put(
        {
          slug: bundle.meta.slug,
          buffers: {},
          style: { slug: style.meta.slug, buffers: p?.buffers ?? {} },
        },
        p?.previewId,
      );
      let error: RenderErrorInfo | null = null;
      try {
        await getOverlayRenderer().render(
          servedFromPreview(session, bundle, style).source,
          sampleContext(0),
        );
      } catch (err) {
        if (!isRenderError(err)) throw err;
        error = err.info;
      }
      return { id: session.id, url: `/o/_preview/${session.id}/`, error };
    }),
  ),
};
