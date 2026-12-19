import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { accessOf, type Caller } from '../entities/overlays/access.js';
import { OverlayError, notFound } from '../entities/overlays/files.js';
import type { Grants, OverlayFile, OverlayStore } from '../entities/overlays/store.js';
import {
  canSeeOverlay,
  editorFiles,
  overlayListItems,
  previewTargets,
  styleFiles,
  styleListItems,
  styleOptions,
  withOwnership,
  type EditorData,
  type EditorFile,
  type PreviewResult,
  type StyleEditorData,
} from '../entities/overlays/editor-api.js';
import { servedFromPreview, type PreviewInput } from '../entities/overlays/previews.js';
import { isRenderError, type RenderErrorInfo } from '../entities/overlays/render.js';
import { sampleContext } from '../entities/overlays/sample.js';
import { pathFrom, serveData, serveFile } from './overlays.js';
import { itemPath, uploadHandlers } from './overlay-upload.js';
import { publicUrlOf } from '../config.js';
import type { OverlayUrl } from '@iracing-engineer/types';

// The hub's overlay and style editor actions and loaders (apps/hub-server/src/pages/{overlays,styles}/*.server.ts) and
// upload endpoints as REST routes (Docs/Specs/server-overlays-editor.md). Signed-in users only, each item to its owner
// and viewers (Docs/Specs/overlay-ownership.md). Bodies are checked for type here; value rules (slugs, paths, kinds,
// limits, ranges) are the store's. Errors are OverlayErrors (HTTPErrors).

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
  height: nullableInt.optional(),
});
const SettingsBody = z.object({
  slug: z.string().optional(),
  name: z.string().optional(),
  width: nullableInt.optional(),
  height: nullableInt.optional(),
  pollMs: z.number().int().optional(),
  live: z.boolean().optional(),
  stylePath: z.string().nullable().optional(),
});
const CreateStyleBody = z.object({ slug: z.string(), name: z.string() });
const StylePatchBody = z.object({ slug: z.string().optional(), name: z.string().optional() });
const DuplicateBody = z.object({ newSlug: z.string(), newName: z.string() });
const SaveBody = z.object({
  content: z.string(),
  /** Last etag the editor saw; null for a new file. */
  expectedEtag: z.string().nullable(),
  /** Overwrite even if the file changed elsewhere (after the user confirms). */
  force: z.boolean().optional(),
});
const RenameBody = z.object({ to: z.string() });
const ViewersBody = z.object({
  userIds: z.array(z.number().int()),
  groups: z.array(z.string().min(1)),
});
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

type Kind = 'overlay' | 'style';

// requireUser runs first, so a request without a user only reaches here in a misconfigured router; it sees nothing.
const callerOf = (req: Request): Caller => ({
  id: req.user?.id ?? Number.NaN,
  groups: req.user?.groups ?? [],
});
const ownerOf = (req: Request) => ({
  id: req.user!.id,
  displayName: req.user!.displayName,
  publicId: req.user!.publicId,
});
const grantsFor = (store: OverlayStore, kind: Kind, path: string): Grants =>
  kind === 'overlay' ? store.grantsOf(path) : store.styleGrantsOf(path);

/**
 * Lets the request through with at least `level` on the `:owner/:slug` overlay or style. No access is a 404, as for
 * a path that does not exist, so a route never tells a caller what exists; a viewer on an owner's route is a 403.
 */
function can(kind: Kind, level: 'viewer' | 'owner'): RequestHandler {
  return (req, _res, next) => {
    const path = itemPath(req);
    const access = accessOf(callerOf(req), grantsFor(storeOf(req), kind, path));
    if (!access) throw notFound(kind, path);
    if (level === 'owner' && access !== 'owner') {
      throw new OverlayError('forbidden', `Only the ${kind}'s owner can change it`);
    }
    next();
  };
}

/**
 * Checks a new viewer set: the owner is never a viewer, and an owner may add only groups they are in (a group shared
 * before they left it may stay).
 */
function checkViewers(req: Request, grants: Grants, body: z.output<typeof ViewersBody>): void {
  if (grants.ownerId !== null && body.userIds.includes(grants.ownerId)) {
    throw new OverlayError('invalid', 'The owner cannot be a viewer');
  }
  const mine = callerOf(req).groups;
  const added = body.groups.filter((g) => !grants.viewers.groups.includes(g) && !mine.includes(g));
  if (added.length) throw new OverlayError('invalid', `You are not in group "${added[0]}"`);
}

/** The file operations an editor router serves, for overlays or for styles. */
interface FileOps {
  list(store: OverlayStore, item: string): EditorFile[];
  /** `expectedEtag`: null = must not exist yet, undefined = no guard (uploads, `force`). */
  save(
    store: OverlayStore,
    item: string,
    path: string,
    content: Buffer,
    expectedEtag?: string | null,
  ): Promise<OverlayFile>;
  rename(store: OverlayStore, item: string, from: string, to: string): Promise<void>;
  remove(store: OverlayStore, item: string, path: string): Promise<void>;
  /** A saved file, for the editor's own views (images, fonts). */
  file(store: OverlayStore, item: string, path: string): OverlayFile | undefined;
}

/**
 * `/:owner/:slug/files…`: list (viewers), save (etag-guarded), rename, delete and upload (the owner); `raw/<path>`, a
 * saved file's bytes for the editor (viewers), so the editor never needs an OBS URL.
 */
function fileRoutes(router: Router, kind: Kind, ops: FileOps, upload: RequestHandler): void {
  router.get('/:owner/:slug/files', can(kind, 'viewer'), (req, res) => {
    res.json(ops.list(storeOf(req), itemPath(req)));
  });

  router.get('/:owner/:slug/raw/*path', can(kind, 'viewer'), (req, res) => {
    const store = storeOf(req);
    serveFile(req, res, (p) => ops.file(store, itemPath(req), p), pathFrom(req.params.path));
  });

  // Checked before the upload is parsed, so a refused upload is never read.
  router.post('/:owner/:slug/files', can(kind, 'owner'), ...uploadHandlers(upload, ops.save));

  router.put('/:owner/:slug/files/*path', can(kind, 'owner'), async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(SaveBody, req);
    const item = itemPath(req);
    const path = pathFrom(req.params.path);
    await ops.save(
      store,
      item,
      path,
      Buffer.from(body.content),
      body.force ? undefined : body.expectedEtag,
    );
    res.json(ops.list(store, item).find((f) => f.path === path));
  });

  router.patch('/:owner/:slug/files/*path', can(kind, 'owner'), async (req, res) => {
    const store = storeOf(req);
    const { to } = parseBody(RenameBody, req);
    await ops.rename(store, itemPath(req), pathFrom(req.params.path), to);
    res.json(ops.list(store, itemPath(req)));
  });

  router.delete('/:owner/:slug/files/*path', can(kind, 'owner'), async (req, res) => {
    const store = storeOf(req);
    await ops.remove(store, itemPath(req), pathFrom(req.params.path));
    res.json(ops.list(store, itemPath(req)));
  });
}

/**
 * Put a preview session and render it once with sample data, so the editor can point at a template error. A template
 * error is still a 200: the editor shows it inline.
 */
async function preview(
  req: Request,
  input: PreviewInput,
  previewId?: string,
): Promise<PreviewResult> {
  const store = storeOf(req);
  const bundle = store.require(input.path);
  const style = input.style ? store.requireStyle(input.style.path) : undefined;
  const userId = (req.user as { id?: number } | undefined)?.id ?? null;
  const session = req.app.overlays.previews.put({ ...input, userId }, previewId);
  let error: RenderErrorInfo | null = null;
  try {
    await req.app.overlays.renderer.render(
      servedFromPreview(session, bundle, style).source,
      sampleContext(0, Date.now(), await req.app.overlays.metricsList(bundle.grants.ownerId)),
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

  const owned = (store: OverlayStore, path: string, req: Request) =>
    withOwnership(store.require(path).meta, store.grantsOf(path), callerOf(req));
  // The OBS URL: the path always, the full URL when the server knows its public address (api.publicUrl).
  const url = (req: Request, path: string, key: string): OverlayUrl => {
    const keyed = `/o/${path}/${key}/`;
    const origin = publicUrlOf(req.app.config);
    return { path: keyed, url: origin ? `${origin}${keyed}` : null };
  };

  router.get('/', (req, res) => {
    res.json({ overlays: overlayListItems(storeOf(req), callerOf(req)) });
  });

  // The data overlays render from, for the editor's Fields and Metrics panels: the caller's live session, with the
  // metrics of the overlay being edited (`?overlay=<owner>/<slug>`, its owner's) or the built-ins only. `_` never
  // starts a public id.
  router.get('/_data', async (req, res) => {
    const userId = (req.user as { id?: number } | undefined)?.id ?? null;
    let ownerId: number | null = null;
    if (typeof req.query.overlay === 'string') {
      const path = req.query.overlay;
      const store = storeOf(req);
      if (!store.get(path) || !accessOf(callerOf(req), store.grantsOf(path)))
        throw notFound('overlay', path);
      ownerId = store.grantsOf(path).ownerId;
    }
    await serveData(req, res, await req.app.overlays.liveFeed(userId, ownerId), () =>
      req.app.overlays.metricsList(ownerId),
    );
  });

  router.post('/', async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(CreateOverlayBody, req);
    const meta = await store.create({
      slug: body.slug,
      name: body.name,
      width: body.width ?? null,
      height: body.height ?? null,
      owner: ownerOf(req),
    });
    res.status(201).json(owned(store, meta.path, req));
  });

  router.get('/:owner/:slug', can('overlay', 'viewer'), (req, res) => {
    const store = storeOf(req);
    const path = itemPath(req);
    const meta = owned(store, path, req);
    const data: EditorData = {
      meta,
      files: editorFiles(store, path),
      styles: styleOptions(store, callerOf(req), meta.stylePath),
    };
    res.json(data);
  });

  // The overlay owner's own metrics, for the editor's Fields (Docs/Specs/metric-builder.md §5): what its template can
  // read besides the built-ins. Viewers see them too, read-only, as they see the overlay.
  router.get('/:owner/:slug/metrics', can('overlay', 'viewer'), async (req, res) => {
    const ownerId = storeOf(req).grantsOf(itemPath(req)).ownerId;
    const rows =
      ownerId === null ? [] : (await req.app.metrics.list(ownerId)).filter((m) => m.owned);
    res.json({
      metrics: rows.map((m) => ({
        name: m.name,
        slug: m.slug,
        shape: m.definition.shape === 'series' ? 'series' : 'value',
        playerOnly: m.definition.source === 'telemetry_samples',
      })),
    });
  });

  router.patch('/:owner/:slug', can('overlay', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const path = itemPath(req);
    const patch = parseBody(SettingsBody, req);
    // Attaching a style needs access to it; keeping the attached one does not.
    const style = patch.stylePath;
    if (style && style !== store.require(path).meta.stylePath) {
      const grants = store.getStyle(style)?.grants;
      if (!grants || !accessOf(callerOf(req), grants)) {
        throw new OverlayError('invalid', `Style "${style}" does not exist`);
      }
    }
    const meta = await store.updateSettings(path, patch);
    res.json(owned(store, meta.path, req));
  });

  router.delete('/:owner/:slug', can('overlay', 'owner'), async (req, res) => {
    await storeOf(req).delete(itemPath(req));
    res.status(204).end();
  });

  router.post('/:owner/:slug/duplicate', can('overlay', 'viewer'), async (req, res) => {
    const store = storeOf(req);
    const { newSlug, newName } = parseBody(DuplicateBody, req);
    const meta = await store.duplicate(itemPath(req), newSlug, newName, ownerOf(req));
    res.status(201).json(owned(store, meta.path, req));
  });

  router.put('/:owner/:slug/viewers', can('overlay', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const path = itemPath(req);
    const body = parseBody(ViewersBody, req);
    checkViewers(req, store.grantsOf(path), body);
    await store.setViewers('overlay', path, body);
    res.json(owned(store, path, req));
  });

  // The caller's own OBS URL (Docs/Specs/overlay-public-urls.md): made on first use, the same after.
  router.put('/:owner/:slug/url', can('overlay', 'viewer'), async (req, res) => {
    const path = itemPath(req);
    res.json(url(req, path, await storeOf(req).ensureKey(path, req.user!.id)));
  });

  // A new key: the caller's old OBS URL stops working.
  router.post('/:owner/:slug/url/reset', can('overlay', 'viewer'), async (req, res) => {
    const path = itemPath(req);
    res.json(url(req, path, await storeOf(req).resetKey(path, req.user!.id)));
  });

  fileRoutes(
    router,
    'overlay',
    {
      list: editorFiles,
      save: (store, item, path, content, expectedEtag) =>
        store.saveFile(item, path, content, expectedEtag),
      rename: (store, item, from, to) => store.renameFile(item, from, to),
      remove: (store, item, path) => store.deleteFile(item, path),
      file: (store, item, path) => store.require(item).files.get(path),
    },
    upload,
  );

  router.post('/:owner/:slug/preview', can('overlay', 'viewer'), async (req, res) => {
    const body = parseBody(PreviewBody, req);
    res.json(await preview(req, { path: itemPath(req), buffers: body.buffers }, body.previewId));
  });

  return router;
}

/** `/api/v1/styles`. */
export function createStyleEditorRouter({ requireUser, upload }: EditorRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  const owned = (store: OverlayStore, path: string, req: Request) =>
    withOwnership(store.requireStyle(path).meta, store.styleGrantsOf(path), callerOf(req));

  router.get('/', (req, res) => {
    res.json({ styles: styleListItems(storeOf(req), callerOf(req)) });
  });

  router.post('/', async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(CreateStyleBody, req);
    const meta = await store.createStyle({ slug: body.slug, name: body.name, owner: ownerOf(req) });
    res.status(201).json(owned(store, meta.path, req));
  });

  router.get('/:owner/:slug', can('style', 'viewer'), (req, res) => {
    const store = storeOf(req);
    const path = itemPath(req);
    const data: StyleEditorData = {
      meta: owned(store, path, req),
      files: styleFiles(store, path),
      overlays: previewTargets(store, path, callerOf(req)),
    };
    res.json(data);
  });

  router.patch('/:owner/:slug', can('style', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const meta = await store.updateStyle(itemPath(req), parseBody(StylePatchBody, req));
    res.json(owned(store, meta.path, req));
  });

  router.delete('/:owner/:slug', can('style', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const caller = callerOf(req);
    await store.deleteStyle(itemPath(req), (overlay) => accessOf(caller, overlay.grants) !== null);
    res.status(204).end();
  });

  router.post('/:owner/:slug/duplicate', can('style', 'viewer'), async (req, res) => {
    const store = storeOf(req);
    const { newSlug, newName } = parseBody(DuplicateBody, req);
    const meta = await store.duplicateStyle(itemPath(req), newSlug, newName, ownerOf(req));
    res.status(201).json(owned(store, meta.path, req));
  });

  router.put('/:owner/:slug/viewers', can('style', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const path = itemPath(req);
    const body = parseBody(ViewersBody, req);
    checkViewers(req, store.styleGrantsOf(path), body);
    await store.setViewers('style', path, body);
    res.json(owned(store, path, req));
  });

  fileRoutes(
    router,
    'style',
    {
      list: styleFiles,
      save: (store, item, path, content, expectedEtag) =>
        store.saveStyleFile(item, path, content, expectedEtag),
      rename: (store, item, from, to) => store.renameStyleFile(item, from, to),
      remove: (store, item, path) => store.deleteStyleFile(item, path),
      file: (store, item, path) => store.requireStyle(item).files.get(path),
    },
    upload,
  );

  // The style's unsaved buffers on an overlay, in place of that overlay's own style.
  router.post('/:owner/:slug/preview', can('style', 'viewer'), async (req, res) => {
    const body = parseBody(StylePreviewBody, req);
    if (!canSeeOverlay(storeOf(req), body.overlay, callerOf(req)))
      throw notFound('overlay', body.overlay);
    res.json(
      await preview(
        req,
        { path: body.overlay, buffers: {}, style: { path: itemPath(req), buffers: body.buffers } },
        body.previewId,
      ),
    );
  });

  return router;
}
