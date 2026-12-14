import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { OverlayError } from '../entities/overlays/files.js';
import type { OverlayFile, OverlayStore } from '../entities/overlays/store.js';
import {
  editorFiles,
  overlayListItems,
  previewTargets,
  styleFiles,
  styleListItems,
  styleOptions,
  type EditorData,
  type EditorFile,
  type PreviewResult,
  type StyleEditorData
} from '../entities/overlays/editor-api.js';
import { servedFromPreview, type PreviewInput } from '../entities/overlays/previews.js';
import { isRenderError, type RenderErrorInfo } from '../entities/overlays/render.js';
import { sampleContext } from '../entities/overlays/sample.js';
import { pathFrom } from './overlays.js';
import { uploadHandlers } from './overlay-upload.js';

// The hub's overlay and style editor actions and loaders (apps/hub-server/src/pages/{overlays,styles}/*.server.ts) and
// upload endpoints as REST routes (Docs/Specs/server-overlays-editor.md). Signed-in users only. Bodies are checked for
// type here; value rules (slugs, paths, kinds, limits, ranges) are the store's. Errors are OverlayErrors (HTTPErrors).

export interface EditorRouterDeps {
  requireUser: RequestHandler;
  /** The multipart parser; createUploadMiddleware() in production. */
  upload: RequestHandler;
}

const nullableInt = z.number().int().nullable();

const CreateOverlayBody = z.object({
  slug: z.string(),
  name: z.string(),
  width: nullableInt.optional(),
  height: nullableInt.optional()
});
const SettingsBody = z.object({
  slug: z.string().optional(),
  name: z.string().optional(),
  width: nullableInt.optional(),
  height: nullableInt.optional(),
  pollMs: z.number().int().optional(),
  live: z.boolean().optional(),
  styleSlug: z.string().nullable().optional()
});
const CreateStyleBody = z.object({ slug: z.string(), name: z.string() });
const StylePatchBody = z.object({ slug: z.string().optional(), name: z.string().optional() });
const DuplicateBody = z.object({ newSlug: z.string(), newName: z.string() });
const SaveBody = z.object({
  content: z.string(),
  /** Last etag the editor saw; null for a new file. */
  expectedEtag: z.string().nullable(),
  /** Overwrite even if the file changed elsewhere (after the user confirms). */
  force: z.boolean().optional()
});
const RenameBody = z.object({ to: z.string() });
const Buffers = z.record(z.string(), z.string());
const PreviewBody = z.object({ buffers: Buffers, previewId: z.string().optional() });
const StylePreviewBody = PreviewBody.extend({ overlay: z.string() });

/** The body, checked against `schema`; a mismatch is `400 invalid` naming the first problem. */
export function parseBody<T extends z.ZodType>(schema: T, req: Request): z.output<T> {
  const result = schema.safeParse(req.body ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  throw new OverlayError('invalid', `${where}${issue.message}`);
}

const storeOf = (req: Request): OverlayStore => req.app.overlays.requireStore();
const slugOf = (req: Request): string => String(req.params.slug);

/** The file operations an editor router serves, for overlays or for styles. */
interface FileOps {
  list(store: OverlayStore, slug: string): EditorFile[];
  /** `expectedEtag`: null = must not exist yet, undefined = no guard (uploads, `force`). */
  save(store: OverlayStore, slug: string, path: string, content: Buffer, expectedEtag?: string | null): Promise<OverlayFile>;
  rename(store: OverlayStore, slug: string, from: string, to: string): Promise<void>;
  remove(store: OverlayStore, slug: string, path: string): Promise<void>;
}

/** `/:slug/files…`: list, save (etag-guarded), rename, delete and upload. */
function fileRoutes(router: Router, ops: FileOps, upload: RequestHandler): void {
  router.get('/:slug/files', (req, res) => {
    res.json(ops.list(storeOf(req), slugOf(req)));
  });

  router.post('/:slug/files', ...uploadHandlers(upload, ops.save));

  router.put('/:slug/files/*path', async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(SaveBody, req);
    const slug = slugOf(req);
    const path = pathFrom(req.params.path);
    await ops.save(store, slug, path, Buffer.from(body.content), body.force ? undefined : body.expectedEtag);
    res.json(ops.list(store, slug).find((f) => f.path === path));
  });

  router.patch('/:slug/files/*path', async (req, res) => {
    const store = storeOf(req);
    const { to } = parseBody(RenameBody, req);
    await ops.rename(store, slugOf(req), pathFrom(req.params.path), to);
    res.json(ops.list(store, slugOf(req)));
  });

  router.delete('/:slug/files/*path', async (req, res) => {
    const store = storeOf(req);
    await ops.remove(store, slugOf(req), pathFrom(req.params.path));
    res.json(ops.list(store, slugOf(req)));
  });
}

/**
 * Put a preview session and render it once with sample data, so the editor can point at a template error. A template
 * error is still a 200: the editor shows it inline.
 */
async function preview(req: Request, input: PreviewInput, previewId?: string): Promise<PreviewResult> {
  const store = storeOf(req);
  const bundle = store.require(input.slug);
  const style = input.style ? store.requireStyle(input.style.slug) : undefined;
  const session = req.app.overlays.previews.put(input, previewId);
  let error: RenderErrorInfo | null = null;
  try {
    await req.app.overlays.renderer.render(
      servedFromPreview(session, bundle, style).source,
      sampleContext(0, Date.now(), req.app.overlays.metrics.exposed())
    );
  } catch (err) {
    if (!isRenderError(err)) throw err;
    error = err.info;
  }
  return { id: session.id, url: `/o/_preview/${session.id}/`, error };
}

/** `/api/v1/overlays`. */
export function createOverlayEditorRouter({ requireUser, upload }: EditorRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', (req, res) => {
    res.json({ overlays: overlayListItems(storeOf(req)) });
  });

  router.post('/', async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(CreateOverlayBody, req);
    res.status(201).json(
      await store.create({ slug: body.slug, name: body.name, width: body.width ?? null, height: body.height ?? null })
    );
  });

  router.get('/:slug', (req, res) => {
    const store = storeOf(req);
    const slug = slugOf(req);
    const data: EditorData = { meta: store.require(slug).meta, files: editorFiles(store, slug), styles: styleOptions(store) };
    res.json(data);
  });

  router.patch('/:slug', async (req, res) => {
    const store = storeOf(req);
    res.json(await store.updateSettings(slugOf(req), parseBody(SettingsBody, req)));
  });

  router.delete('/:slug', async (req, res) => {
    await storeOf(req).delete(slugOf(req));
    res.status(204).end();
  });

  router.post('/:slug/duplicate', async (req, res) => {
    const store = storeOf(req);
    const { newSlug, newName } = parseBody(DuplicateBody, req);
    res.status(201).json(await store.duplicate(slugOf(req), newSlug, newName));
  });

  fileRoutes(
    router,
    {
      list: editorFiles,
      save: (store, slug, path, content, expectedEtag) => store.saveFile(slug, path, content, expectedEtag),
      rename: (store, slug, from, to) => store.renameFile(slug, from, to),
      remove: (store, slug, path) => store.deleteFile(slug, path)
    },
    upload
  );

  router.post('/:slug/preview', async (req, res) => {
    storeOf(req);
    const body = parseBody(PreviewBody, req);
    res.json(await preview(req, { slug: slugOf(req), buffers: body.buffers }, body.previewId));
  });

  return router;
}

/** `/api/v1/styles`. */
export function createStyleEditorRouter({ requireUser, upload }: EditorRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', (req, res) => {
    res.json({ styles: styleListItems(storeOf(req)) });
  });

  router.post('/', async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(CreateStyleBody, req);
    res.status(201).json(await store.createStyle({ slug: body.slug, name: body.name }));
  });

  router.get('/:slug', (req, res) => {
    const store = storeOf(req);
    const slug = slugOf(req);
    const data: StyleEditorData = {
      meta: store.requireStyle(slug).meta,
      files: styleFiles(store, slug),
      overlays: previewTargets(store, slug)
    };
    res.json(data);
  });

  router.patch('/:slug', async (req, res) => {
    const store = storeOf(req);
    res.json(await store.updateStyle(slugOf(req), parseBody(StylePatchBody, req)));
  });

  router.delete('/:slug', async (req, res) => {
    await storeOf(req).deleteStyle(slugOf(req));
    res.status(204).end();
  });

  router.post('/:slug/duplicate', async (req, res) => {
    const store = storeOf(req);
    const { newSlug, newName } = parseBody(DuplicateBody, req);
    res.status(201).json(await store.duplicateStyle(slugOf(req), newSlug, newName));
  });

  fileRoutes(
    router,
    {
      list: styleFiles,
      save: (store, slug, path, content, expectedEtag) => store.saveStyleFile(slug, path, content, expectedEtag),
      rename: (store, slug, from, to) => store.renameStyleFile(slug, from, to),
      remove: (store, slug, path) => store.deleteStyleFile(slug, path)
    },
    upload
  );

  // The style's unsaved buffers on an overlay, in place of that overlay's own style.
  router.post('/:slug/preview', async (req, res) => {
    storeOf(req);
    const body = parseBody(StylePreviewBody, req);
    res.json(
      await preview(
        req,
        { slug: body.overlay, buffers: {}, style: { slug: slugOf(req), buffers: body.buffers } },
        body.previewId
      )
    );
  });

  return router;
}
