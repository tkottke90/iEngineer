import type { Context, Hono } from 'hono';
import type { OverlayContext } from '@iracing-engineer/types';
import { createHash } from 'node:crypto';
import { SLUG_RE, isTemplate, validatePath } from './files.js';
import type { OverlayBundle, OverlayStore } from './store.js';
import { isRenderError, sourceFrom, type OverlayRenderer, type RenderSource } from './render.js';
import type { OverlayStaticAssets } from './static-assets.js';
import { sampleContext } from './sample.js';
import { PREVIEW_ID_RE, servedFromPreview, type PreviewStore } from './previews.js';
import { logger } from '../logger.js';

/** A served overlay: a stored bundle, or (Slice 5) a preview layered on one. */
export interface ServedOverlay {
  base: string;
  pollMs: number;
  live: boolean;
  rev: string;
  source: RenderSource;
  file(path: string): { content: Buffer; contentType: string; etag: string } | undefined;
}

export interface OverlayRouteDeps {
  store: () => OverlayStore | undefined;
  renderer: OverlayRenderer;
  liveContext: () => OverlayContext | undefined;
  assets: OverlayStaticAssets;
  previews?: PreviewStore;
  cspExtra?: string;
}

const CSP_BASE = [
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

/** Content version of a bundle: changes whenever any file or the live setting changes. */
export function bundleRev(b: OverlayBundle): string {
  const h = createHash('sha256').update(String(b.meta.live)).update(String(b.meta.pollMs));
  for (const f of [...b.files.values()].sort((x, y) => x.path.localeCompare(y.path))) {
    h.update(f.path).update(f.etag);
  }
  return h.digest('hex').slice(0, 16);
}

export function servedFromBundle(b: OverlayBundle): ServedOverlay {
  return {
    base: `/o/${b.meta.slug}/`,
    pollMs: b.meta.pollMs,
    live: b.meta.live,
    rev: bundleRev(b),
    source: sourceFrom(b.files.values()),
    file: (path) => b.files.get(path),
  };
}

const notFound = (c: Context): Response => c.text('Not found', 404);

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function errorPage(title: string, detail: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<body style="font:14px system-ui;color:#fecaca;background:#3b1414;margin:0;padding:12px">
<strong>${escapeHtml(title)}</strong><pre style="white-space:pre-wrap">${escapeHtml(detail)}</pre></body>`;
}

/**
 * Render an overlay page. `?source=sample` renders and polls sample data
 * (useful for previews and for checking an overlay in OBS without a session).
 */
export async function renderOverlayPage(
  c: Context,
  served: ServedOverlay,
  deps: Pick<OverlayRouteDeps, 'renderer' | 'liveContext'> & { csp: string },
): Promise<Response> {
  const sample = c.req.query('source') === 'sample';
  const context = sample ? sampleContext(Math.floor(Date.now() / 1000)) : deps.liveContext();
  c.header('Content-Security-Policy', deps.csp);
  c.header('Cache-Control', 'no-store');
  if (!context)
    return c.html(errorPage('Hub is starting', 'The telemetry pipeline is not running yet.'), 503);
  try {
    const html = await deps.renderer.render(
      served.source,
      context,
      served.live
        ? {
            base: served.base,
            pollMs: served.pollMs,
            dataUrl: sample ? '/o/_data?source=sample' : '/o/_data',
            rev: served.rev,
          }
        : undefined,
    );
    return c.html(html);
  } catch (err) {
    if (isRenderError(err)) {
      const { file, line, column, message } = err.info;
      c.header('X-Overlay-Error', encodeURIComponent(JSON.stringify(err.info)));
      return c.html(
        errorPage(
          'Overlay template error',
          `${file ?? 'template'}${line !== null ? `:${line}:${column}` : ''}\n${message}`,
        ),
        500,
      );
    }
    throw err;
  }
}

/** Serve a file from an overlay (not templates), honouring If-None-Match. */
export function serveOverlayFile(c: Context, served: ServedOverlay, path: string): Response {
  try {
    validatePath(path);
  } catch {
    return notFound(c);
  }
  const file = isTemplate(path) ? undefined : served.file(path);
  if (!file) return notFound(c);
  const etag = `"${file.etag}"`;
  c.header('ETag', etag);
  c.header('Cache-Control', 'no-cache');
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304);
  return c.body(new Uint8Array(file.content), 200, { 'Content-Type': file.contentType });
}

/** Path after the overlay base, URL-decoded. */
export function pathAfter(c: Context, prefixLength: number): string {
  try {
    return decodeURIComponent(c.req.path.slice(prefixLength));
  } catch {
    return '';
  }
}

/**
 * Overlay routes (Docs/Specs/overlays.md §6). Fixed `/o/` prefix only —
 * hono-preact forbids catch-alls in api.ts. System routes start with `_`;
 * slugs cannot, so they never collide. All responses are CORS-open: overlays
 * are read-only and LAN-public, and the editor's sandboxed preview frame has
 * an opaque origin.
 */
export function registerOverlayRoutes(app: Hono, deps: OverlayRouteDeps): void {
  const csp = overlayCsp(deps.cspExtra);
  const js = (body: string) => (c: Context) =>
    c.body(body, 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    });

  app.use('/o/*', async (c, next) => {
    await next();
    c.res.headers.set('Access-Control-Allow-Origin', '*');
  });

  app.get('/o/_runtime.js', js(deps.assets.runtimeJs));
  app.get('/o/_filters.js', js(deps.assets.filtersJs));
  app.get('/o/_vendor/nunjucks-slim.min.js', js(deps.assets.nunjucksSlim));
  app.get('/o/_vendor/idiomorph.js', js(deps.assets.idiomorphEsm));

  // Editor previews: unsaved buffers layered over the saved overlay.
  const resolvePreview = (c: Context): ServedOverlay | Response => {
    const id = c.req.param('id') ?? '';
    const session = PREVIEW_ID_RE.test(id) ? deps.previews?.get(id) : undefined;
    const bundle = session ? deps.store()?.get(session.slug) : undefined;
    return session && bundle ? servedFromPreview(session, bundle) : notFound(c);
  };
  app.get('/o/_preview/:id/', async (c) => {
    const served = resolvePreview(c);
    if (served instanceof Response) return served;
    return renderOverlayPage(c, served, { ...deps, csp });
  });
  app.get('/o/_preview/:id/_template.js', (c) => {
    const served = resolvePreview(c);
    if (served instanceof Response) return served;
    try {
      return js(deps.renderer.precompile(served.source))(c);
    } catch (err) {
      return js(`console.error(${JSON.stringify(String((err as Error).message))});`)(c);
    }
  });
  app.get('/o/_preview/:id/*', (c) => {
    const served = resolvePreview(c);
    if (served instanceof Response) return served;
    return serveOverlayFile(c, served, pathAfter(c, served.base.length));
  });

  const resolve = (c: Context): ServedOverlay | Response => {
    const slug = c.req.param('slug') ?? '';
    if (!SLUG_RE.test(slug)) return notFound(c);
    const store = deps.store();
    if (!store?.ready) {
      return c.html(
        errorPage('Overlays are loading', 'Overlay storage is not available yet.'),
        503,
      );
    }
    const bundle = store.get(slug);
    return bundle ? servedFromBundle(bundle) : notFound(c);
  };

  app.get('/o/:slug', (c) => {
    const slug = c.req.param('slug');
    if (!SLUG_RE.test(slug)) return notFound(c);
    const q = new URL(c.req.url).search;
    return c.redirect(`/o/${slug}/${q}`, 301);
  });

  app.get('/o/:slug/', (c) => {
    const served = resolve(c);
    if (served instanceof Response) return served;
    return renderOverlayPage(c, served, { ...deps, csp });
  });

  app.get('/o/:slug/_template.js', (c) => {
    const served = resolve(c);
    if (served instanceof Response) return served;
    try {
      return js(deps.renderer.precompile(served.source))(c);
    } catch (err) {
      logger.warn('[overlays] Precompile failed', { error: String(err) });
      return js(`console.error(${JSON.stringify(String((err as Error).message))});`)(c);
    }
  });

  app.get('/o/:slug/_version', (c) => {
    const served = resolve(c);
    if (served instanceof Response) return served;
    c.header('Cache-Control', 'no-store');
    return c.json({ rev: served.rev });
  });

  app.get('/o/:slug/*', (c) => {
    const served = resolve(c);
    if (served instanceof Response) return served;
    return serveOverlayFile(c, served, pathAfter(c, served.base.length));
  });
}
