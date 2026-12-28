import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { OverlayContext } from '@iracing-engineer/types';
import { SLUG_RE, isTemplate, validatePath } from '../entities/overlays/files.js';
import type { OverlayBundle, OverlayStore, StyleBundle } from '../entities/overlays/store.js';
import {
  isRenderError,
  sourceFrom,
  type OverlayRenderer,
  type RenderSource,
} from '../entities/overlays/render.js';
import type { OverlayStaticAssets } from '../entities/overlays/static-assets.js';
import type { OverlayDataFeed } from '../entities/overlays/data-feed.js';
import { readSample } from '../entities/overlays/data-feed.js';
import { sampleContext } from '../entities/overlays/sample.js';
import type { ExposedMetric } from '../entities/overlays/metrics/types.js';
import {
  PREVIEW_ID_RE,
  effectiveStylePath,
  servedFromPreview,
  type PreviewStore,
} from '../entities/overlays/previews.js';
import { isChartKind, type ChartService } from '../entities/overlays/charts/chart-service.js';

// The hub's overlay routes (apps/hub-server/src/overlays/routes.ts, and /o/_data from its api.ts) on an Express router
// (Docs/Specs/server-overlays-serving.md), plus the editor's previews (Docs/Specs/server-overlays-editor.md). An
// overlay is served only at its keyed URL, /o/<owner public id>/<slug>/<key>/ (Docs/Specs/overlay-public-urls.md).

export interface ServedFile {
  content: Buffer;
  contentType: string;
  etag: string;
}

/** A served overlay: a stored bundle, or a preview layered on one. */
export interface ServedOverlay {
  base: string;
  pollMs: number;
  live: boolean;
  rev: string;
  source: RenderSource;
  /** The attached style's entry stylesheet, injected into the page; null without a style. */
  styleHref: string | null;
  file(path: string): ServedFile | undefined;
  styleFile(path: string): ServedFile | undefined;
  /** Whose live session the overlay shows: the URL key's holder, or the previewing user (null: sample data). */
  userId: number | null;
  /** Whose metrics the overlay reads, with the built-ins: its owner's (Docs/Specs/metric-builder.md §5). */
  ownerId: number | null;
}

export interface OverlayRouterDeps {
  store: () => OverlayStore | undefined;
  renderer: OverlayRenderer;
  /** The live data for a key holder: their own live session's feed with the owner's metrics, or null (sample data). */
  feedFor: (holderId: number | null, ownerId: number | null) => Promise<OverlayDataFeed | null>;
  /** Editor preview sessions. */
  previews: PreviewStore;
  /** The metrics an owner's overlays read, for sample data; null is the built-ins only. */
  metricsList: (ownerId: number | null) => Promise<readonly ExposedMetric[]>;
  assets: OverlayStaticAssets;
  charts: Pick<ChartService, 'render'>;
  cspExtra?: string;
  logger: NamespacedLogger;
}

/**
 * Everything served from a user's files runs with an origin of its own, so its scripts cannot use the sign-in of
 * whoever opens it: no cookies, storage or readable calls to the API (Docs/Specs/overlays.md §10). Never add
 * `allow-same-origin`, which undoes it.
 */
const SANDBOX = 'sandbox allow-scripts';

const CSP_BASE = [
  SANDBOX,
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https:",
  "font-src 'self' https: data:",
  "img-src 'self' https: data:",
  "connect-src 'self'",
];

export function overlayCsp(extra?: string): string {
  const directives = [...CSP_BASE];
  for (const part of (extra ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const [name, ...sources] = part.split(/\s+/);
    const i = directives.findIndex((d) => d.startsWith(`${name} `));
    if (i === -1) directives.push(part);
    else directives[i] = `${directives[i]} ${sources.join(' ')}`;
  }
  return directives.join('; ');
}

const hashFiles = (
  h: ReturnType<typeof createHash>,
  files: Map<string, { path: string; etag: string }>,
) => {
  for (const f of [...files.values()].sort((x, y) => x.path.localeCompare(y.path))) {
    h.update(f.path).update(f.etag);
  }
};

/** Content version of a style: changes whenever any of its files changes. */
export function styleRev(style: StyleBundle): string {
  const h = createHash('sha256').update(style.meta.path);
  hashFiles(h, style.files);
  return h.digest('hex').slice(0, 16);
}

/** Content version of a bundle: changes whenever any file, the live setting, the poll interval or the attached style (or any of its files) changes. */
export function bundleRev(b: OverlayBundle, style?: StyleBundle): string {
  const h = createHash('sha256').update(String(b.meta.live)).update(String(b.meta.pollMs));
  hashFiles(h, b.files);
  h.update(style ? styleRev(style) : 'no-style');
  return h.digest('hex').slice(0, 16);
}

/** An overlay at its keyed URL: everything it loads, its style's files included, sits under that URL. */
export function servedFromBundle(
  b: OverlayBundle,
  key: string,
  style?: StyleBundle,
  userId: number | null = null,
): ServedOverlay {
  const base = `/o/${b.meta.path}/${key}/`;
  return {
    base,
    pollMs: b.meta.pollMs,
    live: b.meta.live,
    rev: bundleRev(b, style),
    source: sourceFrom(b.files.values()),
    styleHref: style ? `${base}_style/style.css?v=${styleRev(style)}` : null,
    file: (path) => b.files.get(path),
    styleFile: (path) => style?.files.get(path),
    userId,
    ownerId: b.grants.ownerId,
  };
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The app's panel (`.ht-plate` and `.ht-plate-title` in apps/frontend/src/index.css, colours from the theme's tokens),
// inlined: an overlay page cannot load the app's stylesheet. The page is transparent, so in OBS only the card shows.
const CARD_CSS = `html,body{margin:0;background:transparent}
body{padding:12px;color:#e4e4e4;font:14px/1.45 "Chakra Petch","Rajdhani",ui-sans-serif,system-ui,sans-serif}
.plate{--cut:16px;--bw:3px;--edge:#4a4a4a;--tab:#a3ce42;position:relative;isolation:isolate;display:inline-block;
box-sizing:border-box;max-width:min(28rem,100%);padding:16px 20px;filter:drop-shadow(0 6px 10px rgb(0 0 0/.55))}
.plate[data-tone=danger]{--edge:#e0573c;--tab:#e0573c}
.plate::before,.plate::after{content:'';position:absolute;z-index:-1;--c:var(--cut);clip-path:polygon(var(--c) 0,
calc(100% - var(--c)) 0,100% var(--c),100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,var(--c) 100%,
0 calc(100% - var(--c)),0 var(--c))}
.plate::before{inset:0;background:var(--edge)}
.plate::after{inset:var(--bw);--c:calc(var(--cut) - var(--bw)*.586);background:linear-gradient(180deg,#1c1c1c,#151515)}
h1{display:flex;align-items:center;gap:10px;margin:0;font-size:13px;font-weight:700;letter-spacing:.14em;
text-transform:uppercase;color:#9a9a9a}
h1::before{content:'';flex-shrink:0;width:18px;height:5px;transform:skewX(-30deg);background:var(--tab)}
p{margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}`;

/** A small card in the app's panel style on a transparent page: what OBS shows when an overlay cannot render. */
function errorPage(title: string, detail: string, tone: 'normal' | 'danger' = 'normal'): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escapeHtml(title)}</title><style>${CARD_CSS}</style>
<body><div class="plate" data-tone="${tone}"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></div></body>`;
}

const notFound = (res: Response) => void res.status(404).type('text/plain').send('Not found');

/** A user's public id, as overlay URLs carry it. */
export const PUBLIC_ID_RE = /^[0-9a-f]{16}$/;
/** An OBS URL key: 22 base64url characters. */
export const KEY_RE = /^[A-Za-z0-9_-]{22}$/;

/**
 * The data feed for the polling runtime (and the editor's reference panels): the user's live session, or sample data
 * when they have none (Docs/Specs/concurrent-sessions.md §3). 204 = unchanged since `since`; `?source=sample` reads
 * sample data.
 */
export async function serveData(
  req: Request,
  res: Response,
  feed: OverlayDataFeed | null,
  metrics: () => Promise<readonly ExposedMetric[]>,
): Promise<void> {
  res.set('Cache-Control', 'no-store');
  const sinceRaw = req.query.since;
  const since = typeof sinceRaw === 'string' && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : null;
  const out =
    req.query.source === 'sample' || !feed
      ? readSample(since, Date.now(), await metrics())
      : feed.read(since);
  if (out.body === null) return void res.status(204).end();
  res.status(200).type('application/json; charset=utf-8').send(out.body);
}

/** Joins and decodes an Express 5 wildcard (an array of segments); '' when it does not decode. */
export function pathFrom(segments: unknown): string {
  try {
    return decodeURIComponent(
      Array.isArray(segments) ? segments.join('/') : String(segments ?? ''),
    );
  } catch {
    return '';
  }
}

/** Serve a stored file (never a template), honouring If-None-Match. */
export function serveFile(
  req: Request,
  res: Response,
  lookup: (path: string) => ServedFile | undefined,
  path: string,
): void {
  try {
    validatePath(path);
  } catch {
    return notFound(res);
  }
  const file = isTemplate(path) ? undefined : lookup(path);
  if (!file) return notFound(res);
  const etag = `"${file.etag}"`;
  res.set('ETag', etag);
  res.set('Cache-Control', 'no-cache');
  // An SVG opened by itself runs its scripts, here and through the editor's `raw/` route.
  res.set('Content-Security-Policy', SANDBOX);
  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return;
  }
  res.status(200).type(file.contentType).send(file.content);
}

/**
 * Overlay routes under the fixed `/o/` prefix, public (OBS loads them without credentials) and CORS-open. An overlay
 * and everything it loads live under its keyed URL; only the generic runtime code is outside it. System routes start
 * with `_`, which never starts a public id. Serving reads only memory.
 */
export function createOverlayRouter(deps: OverlayRouterDeps): Router {
  // Strict: `/o/x` and `/o/x/` differ, and relative URLs inside an overlay depend on the trailing slash.
  const router = Router({ strict: true });
  const csp = overlayCsp(deps.cspExtra);
  const js = (res: Response, body: string) =>
    void res
      .status(200)
      .set('Cache-Control', 'no-cache')
      .type('text/javascript; charset=utf-8')
      .send(body);
  // No Referer: a template may load external resources, and the page's URL holds its key.
  const html = (res: Response, status: number, body: string) =>
    void res
      .status(status)
      .set('Content-Security-Policy', csp)
      .set('Referrer-Policy', 'no-referrer')
      .type('text/html; charset=utf-8')
      .send(body);
  const loading = (res: Response) =>
    html(res, 503, errorPage('Overlays are loading', 'Overlay storage is not available yet.'));
  // The same answer whatever failed (owner, slug, key, access), so a URL never tells what exists.
  const overlayNotFound = (res: Response) =>
    html(res, 404, errorPage('Overlay not found', "Copy the overlay's URL again from iEngineer."));

  router.use((_req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    next();
  });

  router.get('/_runtime.js', (_req, res) => js(res, deps.assets.runtimeJs));
  router.get('/_filters.js', (_req, res) => js(res, deps.assets.filtersJs));
  router.get('/_vendor/nunjucks-slim.min.js', (_req, res) => js(res, deps.assets.nunjucksSlim));
  router.get('/_vendor/idiomorph.js', (_req, res) => js(res, deps.assets.idiomorphEsm));

  // A chart is cached by its URL, which names one page load: an element the runtime rebuilds shows the same drawing.
  const chartImage = async (req: Request, res: Response, served: ServedOverlay) => {
    const kind = String(req.params.file).replace(/\.svg$/, '');
    if (!isChartKind(kind) || !String(req.params.file).endsWith('.svg')) return notFound(res);
    const svg = await deps.charts.render(kind, req.query, {
      userId: served.userId,
      ownerId: served.ownerId,
    });
    res
      .status(200)
      .set('Cache-Control', 'private, max-age=86400')
      .set('Content-Security-Policy', "default-src 'none'")
      .type('image/svg+xml; charset=utf-8')
      .send(svg);
  };

  // Editor previews: unsaved buffers layered over the saved overlay and style. The random id is the capability.
  const resolvePreview = (req: Request, res: Response): ServedOverlay | null => {
    const id = String(req.params.id);
    const session = PREVIEW_ID_RE.test(id) ? deps.previews.get(id) : undefined;
    const store = deps.store();
    const bundle = session ? store?.get(session.path) : undefined;
    if (!session || !bundle) {
      notFound(res);
      return null;
    }
    return servedFromPreview(session, bundle, store?.getStyle(effectiveStylePath(session, bundle)));
  };

  router.get('/_preview/:id/', async (req, res) => {
    const served = resolvePreview(req, res);
    if (served) await renderOverlayPage(req, res, served);
  });
  router.get('/_preview/:id/_template.js', (req, res) => {
    const served = resolvePreview(req, res);
    if (served) precompiled(res, served);
  });
  router.get('/_preview/:id/_chart/:file', async (req, res) => {
    const served = resolvePreview(req, res);
    if (served) await chartImage(req, res, served);
  });
  router.get('/_preview/:id/_data', async (req, res) => {
    const served = resolvePreview(req, res);
    if (served)
      await serveData(req, res, await deps.feedFor(served.userId, served.ownerId), () =>
        deps.metricsList(served.ownerId),
      );
  });
  // Before the catch-all below; overlay paths never start with `_`.
  router.get('/_preview/:id/_style/*path', (req, res) => {
    const served = resolvePreview(req, res);
    if (served) serveFile(req, res, served.styleFile, pathFrom(req.params.path));
  });
  router.get('/_preview/:id/*path', (req, res) => {
    const served = resolvePreview(req, res);
    if (served) serveFile(req, res, served.file, pathFrom(req.params.path));
  });

  /** The overlay a keyed URL may serve: in memory, by `store.serve`. */
  const resolve = (req: Request, res: Response): ServedOverlay | null => {
    const owner = String(req.params.owner ?? '');
    const slug = String(req.params.slug ?? '');
    const key = String(req.params.key ?? '');
    if (!PUBLIC_ID_RE.test(owner) || !SLUG_RE.test(slug) || !KEY_RE.test(key)) {
      overlayNotFound(res);
      return null;
    }
    const store = deps.store();
    if (!store?.ready) {
      loading(res);
      return null;
    }
    const bundle = store.serve(`${owner}/${slug}`, key);
    if (!bundle) {
      overlayNotFound(res);
      return null;
    }
    const style = store.getStyle(bundle.meta.stylePath);
    if (bundle.meta.stylePath && !style) {
      deps.logger.warn('Attached overlay style missing; serving without it', {
        overlay: bundle.meta.path,
        style: bundle.meta.stylePath,
      });
    }
    return servedFromBundle(bundle, key, style, store.keyHolder(key));
  };

  // `?source=sample` renders and polls sample data (previews, and checking an overlay in OBS without a session).
  const renderOverlayPage = async (req: Request, res: Response, served: ServedOverlay) => {
    const sample = req.query.source === 'sample';
    const feed = sample ? null : await deps.feedFor(served.userId, served.ownerId);
    // No live session for the user: the overlay shows sample data until they have one.
    const context: OverlayContext =
      feed?.current().context ??
      sampleContext(
        Math.floor(Date.now() / 1000),
        Date.now(),
        await deps.metricsList(served.ownerId),
      );
    res.set('Cache-Control', 'no-store');
    const chart = { sample, load: randomBytes(6).toString('hex') };
    try {
      const page = await deps.renderer.render(served.source, context, {
        chart,
        styleHref: served.styleHref,
        runtime: served.live
          ? {
              base: served.base,
              pollMs: served.pollMs,
              dataUrl: `${served.base}_data${sample ? '?source=sample' : ''}`,
              rev: served.rev,
              chart,
            }
          : undefined,
      });
      html(res, 200, page);
    } catch (err) {
      if (!isRenderError(err)) throw err;
      const { file, line, column, message } = err.info;
      res.set('X-Overlay-Error', encodeURIComponent(JSON.stringify(err.info)));
      html(
        res,
        500,
        errorPage(
          'Overlay template error',
          `${file ?? 'template'}${line !== null ? `:${line}:${column}` : ''}\n${message}`,
          'danger',
        ),
      );
    }
  };

  const precompiled = (res: Response, served: ServedOverlay) => {
    try {
      js(res, deps.renderer.precompile(served.source));
    } catch (err) {
      deps.logger.warn('Overlay precompile failed', { error: String(err) });
      js(res, `console.error(${JSON.stringify(String((err as Error).message))});`);
    }
  };

  router.get('/:owner/:slug/:key', (req, res) => {
    const { owner, slug, key } = req.params;
    if (!PUBLIC_ID_RE.test(owner) || !SLUG_RE.test(slug) || !KEY_RE.test(key))
      return overlayNotFound(res);
    const q = req.originalUrl.includes('?')
      ? req.originalUrl.slice(req.originalUrl.indexOf('?'))
      : '';
    res.redirect(301, `/o/${owner}/${slug}/${key}/${q}`);
  });

  router.get('/:owner/:slug/:key/', async (req, res) => {
    const served = resolve(req, res);
    if (served) await renderOverlayPage(req, res, served);
  });

  router.get('/:owner/:slug/:key/_template.js', (req, res) => {
    const served = resolve(req, res);
    if (served) precompiled(res, served);
  });

  router.get('/:owner/:slug/:key/_version', (req, res) => {
    const served = resolve(req, res);
    if (served) res.set('Cache-Control', 'no-store').json({ rev: served.rev });
  });

  router.get('/:owner/:slug/:key/_chart/:file', async (req, res) => {
    const served = resolve(req, res);
    if (served) await chartImage(req, res, served);
  });
  router.get('/:owner/:slug/:key/_data', async (req, res) => {
    const served = resolve(req, res);
    if (served)
      await serveData(req, res, await deps.feedFor(served.userId, served.ownerId), () =>
        deps.metricsList(served.ownerId),
      );
  });

  // The attached style's files. Before the catch-all; overlay paths never start with `_`.
  router.get('/:owner/:slug/:key/_style/*path', (req, res) => {
    const served = resolve(req, res);
    if (served) serveFile(req, res, served.styleFile, pathFrom(req.params.path));
  });

  router.get('/:owner/:slug/:key/*path', (req, res) => {
    const served = resolve(req, res);
    if (served) serveFile(req, res, served.file, pathFrom(req.params.path));
  });

  // Anything else under /o, such as an OBS source still on an old /o/<slug>/ URL: the same answer as a bad key.
  router.use((_req, res) => overlayNotFound(res));

  return router;
}
