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
  type StyleEditorData
} from '../entities/overlays/editor-api.js';
import { servedFromPreview, type PreviewInput } from '../entities/overlays/previews.js';
import { isRenderError, type RenderErrorInfo } from '../entities/overlays/render.js';
import { sampleContext } from '../entities/overlays/sample.js';
import { pathFrom } from './overlays.js';
import { uploadHandlers } from './overlay-upload.js';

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
const ViewersBody = z.object({ userIds: z.array(z.number().int()), groups: z.array(z.string().min(1)) });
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

type Kind = 'overlay' | 'style';

// requireUser runs first, so a request without a user only reaches here in a misconfigured router; it sees nothing.
const callerOf = (req: Request): Caller => ({ id: req.user?.id ?? Number.NaN, groups: req.user?.groups ?? [] });
const ownerOf = (req: Request) => ({ id: req.user!.id, displayName: req.user!.displayName });
const grantsFor = (store: OverlayStore, kind: Kind, slug: string): Grants =>
  kind === 'overlay' ? store.grantsOf(slug) : store.styleGrantsOf(slug);

/**
 * Lets the request through with at least `level` on the `:slug` overlay or style. No access is a 404, as for a slug
 * that does not exist, so a route never tells a caller what exists; a viewer on an owner's route is a 403.
 */
function can(kind: Kind, level: 'viewer' | 'owner'): RequestHandler {
  return (req, _res, next) => {
    const slug = slugOf(req);
    const access = accessOf(callerOf(req), grantsFor(storeOf(req), kind, slug));
    if (!access) throw notFound(kind, slug);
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
  list(store: OverlayStore, slug: string): EditorFile[];
  /** `expectedEtag`: null = must not exist yet, undefined = no guard (uploads, `force`). */
  save(store: OverlayStore, slug: string, path: string, content: Buffer, expectedEtag?: string | null): Promise<OverlayFile>;
  rename(store: OverlayStore, slug: string, from: string, to: string): Promise<void>;
  remove(store: OverlayStore, slug: string, path: string): Promise<void>;
}

/** `/:slug/files…`: list (viewers), save (etag-guarded), rename, delete and upload (the owner). */
function fileRoutes(router: Router, kind: Kind, ops: FileOps, upload: RequestHandler): void {
  router.get('/:slug/files', can(kind, 'viewer'), (req, res) => {
    res.json(ops.list(storeOf(req), slugOf(req)));
  });

  // Checked before the upload is parsed, so a refused upload is never read.
  router.post('/:slug/files', can(kind, 'owner'), ...uploadHandlers(upload, ops.save));

  router.put('/:slug/files/*path', can(kind, 'owner'), async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(SaveBody, req);
    const slug = slugOf(req);
    const path = pathFrom(req.params.path);
    await ops.save(store, slug, path, Buffer.from(body.content), body.force ? undefined : body.expectedEtag);
    res.json(ops.list(store, slug).find((f) => f.path === path));
  });

  router.patch('/:slug/files/*path', can(kind, 'owner'), async (req, res) => {
    const store = storeOf(req);
    const { to } = parseBody(RenameBody, req);
    await ops.rename(store, slugOf(req), pathFrom(req.params.path), to);
    res.json(ops.list(store, slugOf(req)));
  });

  router.delete('/:slug/files/*path', can(kind, 'owner'), async (req, res) => {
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

  const owned = (store: OverlayStore, slug: string, req: Request) =>
    withOwnership(store.require(slug).meta, store.grantsOf(slug), callerOf(req));

  router.get('/', (req, res) => {
    res.json({ overlays: overlayListItems(storeOf(req), callerOf(req)) });
  });

  router.post('/', async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(CreateOverlayBody, req);
    const meta = await store.create({
      slug: body.slug,
      name: body.name,
      width: body.width ?? null,
      height: body.height ?? null,
      owner: ownerOf(req)
    });
    res.status(201).json(owned(store, meta.slug, req));
  });

  router.get('/:slug', can('overlay', 'viewer'), (req, res) => {
    const store = storeOf(req);
    const slug = slugOf(req);
    const meta = owned(store, slug, req);
    const data: EditorData = {
      meta,
      files: editorFiles(store, slug),
      styles: styleOptions(store, callerOf(req), meta.styleSlug)
    };
    res.json(data);
  });

  router.patch('/:slug', can('overlay', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const slug = slugOf(req);
    const patch = parseBody(SettingsBody, req);
    // Attaching a style needs access to it; keeping the attached one does not.
    const style = patch.styleSlug;
    if (style && style !== store.require(slug).meta.styleSlug) {
      const grants = store.getStyle(style)?.grants;
      if (!grants || !accessOf(callerOf(req), grants)) {
        throw new OverlayError('invalid', `Style "${style}" does not exist`);
      }
    }
    const meta = await store.updateSettings(slug, patch);
    res.json(owned(store, meta.slug, req));
  });

  router.delete('/:slug', can('overlay', 'owner'), async (req, res) => {
    await storeOf(req).delete(slugOf(req));
    res.status(204).end();
  });

  router.post('/:slug/duplicate', can('overlay', 'viewer'), async (req, res) => {
    const store = storeOf(req);
    const { newSlug, newName } = parseBody(DuplicateBody, req);
    const meta = await store.duplicate(slugOf(req), newSlug, newName, ownerOf(req));
    res.status(201).json(owned(store, meta.slug, req));
  });

  router.put('/:slug/viewers', can('overlay', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const slug = slugOf(req);
    const body = parseBody(ViewersBody, req);
    checkViewers(req, store.grantsOf(slug), body);
    await store.setViewers('overlay', slug, body);
    res.json(owned(store, slug, req));
  });

  fileRoutes(
    router,
    'overlay',
    {
      list: editorFiles,
      save: (store, slug, path, content, expectedEtag) => store.saveFile(slug, path, content, expectedEtag),
      rename: (store, slug, from, to) => store.renameFile(slug, from, to),
      remove: (store, slug, path) => store.deleteFile(slug, path)
    },
    upload
  );

  router.post('/:slug/preview', can('overlay', 'viewer'), async (req, res) => {
    const body = parseBody(PreviewBody, req);
    res.json(await preview(req, { slug: slugOf(req), buffers: body.buffers }, body.previewId));
  });

  return router;
}

/** `/api/v1/styles`. */
export function createStyleEditorRouter({ requireUser, upload }: EditorRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  const owned = (store: OverlayStore, slug: string, req: Request) =>
    withOwnership(store.requireStyle(slug).meta, store.styleGrantsOf(slug), callerOf(req));

  router.get('/', (req, res) => {
    res.json({ styles: styleListItems(storeOf(req), callerOf(req)) });
  });

  router.post('/', async (req, res) => {
    const store = storeOf(req);
    const body = parseBody(CreateStyleBody, req);
    const meta = await store.createStyle({ slug: body.slug, name: body.name, owner: ownerOf(req) });
    res.status(201).json(owned(store, meta.slug, req));
  });

  router.get('/:slug', can('style', 'viewer'), (req, res) => {
    const store = storeOf(req);
    const slug = slugOf(req);
    const data: StyleEditorData = {
      meta: owned(store, slug, req),
      files: styleFiles(store, slug),
      overlays: previewTargets(store, slug, callerOf(req))
    };
    res.json(data);
  });

  router.patch('/:slug', can('style', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const meta = await store.updateStyle(slugOf(req), parseBody(StylePatchBody, req));
    res.json(owned(store, meta.slug, req));
  });

  router.delete('/:slug', can('style', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const caller = callerOf(req);
    await store.deleteStyle(slugOf(req), (overlay) => accessOf(caller, overlay.grants) !== null);
    res.status(204).end();
  });

  router.post('/:slug/duplicate', can('style', 'viewer'), async (req, res) => {
    const store = storeOf(req);
    const { newSlug, newName } = parseBody(DuplicateBody, req);
    const meta = await store.duplicateStyle(slugOf(req), newSlug, newName, ownerOf(req));
    res.status(201).json(owned(store, meta.slug, req));
  });

  router.put('/:slug/viewers', can('style', 'owner'), async (req, res) => {
    const store = storeOf(req);
    const slug = slugOf(req);
    const body = parseBody(ViewersBody, req);
    checkViewers(req, store.styleGrantsOf(slug), body);
    await store.setViewers('style', slug, body);
    res.json(owned(store, slug, req));
  });

  fileRoutes(
    router,
    'style',
    {
      list: styleFiles,
      save: (store, slug, path, content, expectedEtag) => store.saveStyleFile(slug, path, content, expectedEtag),
      rename: (store, slug, from, to) => store.renameStyleFile(slug, from, to),
      remove: (store, slug, path) => store.deleteStyleFile(slug, path)
    },
    upload
  );

  // The style's unsaved buffers on an overlay, in place of that overlay's own style.
  router.post('/:slug/preview', can('style', 'viewer'), async (req, res) => {
    const body = parseBody(StylePreviewBody, req);
    if (!canSeeOverlay(storeOf(req), body.overlay, callerOf(req))) throw notFound('overlay', body.overlay);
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
