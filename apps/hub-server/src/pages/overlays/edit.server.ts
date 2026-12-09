import { defineAction, defineLoader } from 'hono-preact';
import {
  editorFiles,
  requireStore,
  run,
  str,
  styleOptions,
  type EditorData,
  type EditorFile,
  type EditorResult,
  type PreviewResult,
} from '../../overlays/editor-api.js';
import type { OverlayMeta } from '../../overlays/store.js';
import { getPreviewStore, servedFromPreview } from '../../overlays/previews.js';
import { getOverlayRenderer, isRenderError, type RenderErrorInfo } from '../../overlays/render.js';
import { sampleContext } from '../../overlays/sample.js';
import { getRuntime } from '../../server/runtime.js';

export const serverLoaders = {
  default: defineLoader<EditorData>(async (ctx) => {
    const slug = String(ctx.location.pathParams.slug ?? '');
    const store = getRuntime()?.overlays;
    if (!store?.ready) return { ready: false, meta: null, files: [], styles: [] };
    const bundle = store.get(slug);
    return bundle
      ? {
          ready: true,
          meta: bundle.meta,
          files: editorFiles(store, slug),
          styles: styleOptions(store),
        }
      : { ready: true, meta: null, files: [], styles: [] };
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
      await store.saveFile(
        slug,
        path,
        Buffer.from(str(p?.content, 'content')),
        p?.force ? undefined : (p?.expectedEtag ?? null),
      );
      return editorFiles(store, slug).find((f) => f.path === path)!;
    }),
  ),
  listFiles: defineAction<{ slug: string }, EditorResult<EditorFile[]>>(async (_ctx, p) =>
    run(() => editorFiles(requireStore(), str(p?.slug, 'slug'))),
  ),
  renameFile: defineAction<{ slug: string; from: string; to: string }, EditorResult<EditorFile[]>>(
    async (_ctx, p) =>
      run(async () => {
        const store = requireStore();
        await store.renameFile(str(p?.slug, 'slug'), str(p?.from, 'from'), str(p?.to, 'to'));
        return editorFiles(store, p.slug);
      }),
  ),
  deleteFile: defineAction<{ slug: string; path: string }, EditorResult<EditorFile[]>>(
    async (_ctx, p) =>
      run(async () => {
        const store = requireStore();
        await store.deleteFile(str(p?.slug, 'slug'), str(p?.path, 'path'));
        return editorFiles(store, p.slug);
      }),
  ),
  updateSettings: defineAction<
    {
      slug: string;
      settings: {
        slug?: string;
        name?: string;
        width?: number | null;
        height?: number | null;
        pollMs?: number;
        live?: boolean;
        styleSlug?: string | null;
      };
    },
    EditorResult<OverlayMeta>
  >(async (_ctx, p) =>
    run(() => requireStore().updateSettings(str(p?.slug, 'slug'), p?.settings ?? {})),
  ),
  deleteOverlay: defineAction<{ slug: string }, EditorResult<true>>(async (_ctx, p) =>
    run(async () => {
      await requireStore().delete(str(p?.slug, 'slug'));
      return true as const;
    }),
  ),
  /**
   * Layer unsaved buffers over the saved overlay in a preview session and
   * check that it renders. The frame loads `url`; `error` (if any) points at
   * the template file/line.
   */
  preview: defineAction<
    { slug: string; buffers: Record<string, string>; previewId?: string },
    EditorResult<PreviewResult>
  >(async (_ctx, p) =>
    run(async () => {
      const store = requireStore();
      const bundle = store.require(str(p?.slug, 'slug'));
      const session = getPreviewStore().put(
        { slug: bundle.meta.slug, buffers: p?.buffers ?? {} },
        p?.previewId,
      );
      let error: RenderErrorInfo | null = null;
      try {
        await getOverlayRenderer().render(
          servedFromPreview(session, bundle).source,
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
