import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { getSnapshot } from './state/race-state.js';
import { createCommandConnection } from './redis/client.js';
import { ensurePipelineStarted } from './server/bootstrap.js';
import { healthReport } from './server/health.js';
import { getRuntime } from './server/runtime.js';
import { readSample } from './overlays/data-feed.js';
import { registerOverlayRoutes } from './overlays/routes.js';
import { getOverlayRenderer } from './overlays/render.js';
import { isEditorRequest } from './auth/editor-request.js';
import { editorSecret } from './auth/secret.js';
import { OVERLAY_ASSETS } from './overlays/static-assets.js';
import { getPreviewStore } from './overlays/previews.js';
import { isOverlayError } from './overlays/files.js';
import { registerMetricsRoutes } from './metrics/routes.js';
import { getMetricsPool } from './metrics/pool.js';
import { getPool } from './db/client.js';
import { getTelemetryState } from './state/telemetry-store.js';

// The built server entry imports this module, so this starts the pipeline in
// production. In dev the Vite plugin calls it too; it is idempotent.
ensurePipelineStarted();

// Your custom HTTP routes and Hono middleware go here. The framework
// mounts this app ahead of its reserved /__loaders path
// and the SSR catch-all. See https://framework.sbesh.com/docs/hono-middleware
const app = new Hono();

// Static files from public/. Built: `vite build` copies them to dist/client
// (this module runs from dist/server). Dev: served straight from public/.
// The Node adapter serves the JS bundle under /static itself; these routes
// cover the rest, with content types from the file extension.
const STATIC_ROOT = [
  fileURLToPath(new URL('../client', import.meta.url)),
  fileURLToPath(new URL('../public', import.meta.url)),
].find((dir) => existsSync(dir));
if (STATIC_ROOT) {
  const assets = serveStatic({ root: STATIC_ROOT });
  app.use('/assets/*', assets);
  app.use('/favicon.svg', assets);
  // A missing asset is a 404, not the SSR page.
  app.all('/assets/*', (c) => c.notFound());
}

// 200 when the hub is serving and Redis is reachable (PostgreSQL problems are
// reported as "degraded" but do not fail the check: live analysis continues).
app.get('/healthz', async (c) => {
  const report = await healthReport();
  return c.json(report, report.redis === 'down' ? 503 : 200);
});

// Overlay data feed for the polling runtime (Docs/Specs/overlays.md §6–7).
// Read-only and LAN-public; CORS-open because the editor's sandboxed preview
// frame has an opaque origin. 204 = unchanged since `since`.
app.get('/o/_data', (c) => {
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Cache-Control', 'no-store');
  const sinceRaw = c.req.query('since');
  const since = sinceRaw !== undefined && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : null;
  let res;
  if (c.req.query('source') === 'sample') {
    res = readSample(since);
  } else {
    const rt = getRuntime();
    if (!rt) return c.json({ error: 'pipeline not started' }, 503);
    res = rt.overlayFeed.read(since);
  }
  if (res.body === null) return c.body(null, 204);
  return c.body(res.body, 200, { 'Content-Type': 'application/json; charset=utf-8' });
});

// Editor-only HTTP endpoints (binary uploads) need the same secret cookie as
// the /overlays pages.
app.use('/api/overlays/*', async (c, next) => {
  if (!editorSecret()) return c.json({ error: 'Editing is disabled: set HUB_SECRET' }, 403);
  if (!isEditorRequest(c)) return c.json({ error: 'Sign in to the overlay editor first' }, 401);
  await next();
});

registerOverlayRoutes(app, {
  store: () => getRuntime()?.overlays,
  renderer: getOverlayRenderer(),
  liveContext: () => getRuntime()?.overlayFeed.current().context,
  assets: OVERLAY_ASSETS,
  previews: getPreviewStore(),
  cspExtra: process.env.OVERLAY_CSP_EXTRA,
});

// Upload files (images, fonts, or any allowed type) into an overlay. Multipart
// form: one or more `file` fields; an optional `dir` field prefixes the paths.
app.post('/api/overlays/:slug/files', async (c) => {
  const store = getRuntime()?.overlays;
  if (!store?.ready) return c.json({ error: 'Overlay storage is not available' }, 503);
  const slug = c.req.param('slug');
  const body = await c.req.parseBody({ all: true });
  const dir = typeof body.dir === 'string' ? body.dir.replace(/^\/+|\/+$/g, '') : '';
  const files = ([] as unknown[])
    .concat(body.file ?? [])
    .filter((f): f is File => f instanceof File);
  if (files.length === 0) return c.json({ error: 'No files in the "file" field' }, 400);
  const saved: Array<{ path: string; size: number; etag: string }> = [];
  try {
    for (const f of files) {
      const path = dir ? `${dir}/${f.name}` : f.name;
      const file = await store.saveFile(slug, path, Buffer.from(await f.arrayBuffer()));
      saved.push({ path: file.path, size: file.size, etag: file.etag });
    }
  } catch (err) {
    if (isOverlayError(err)) {
      const status =
        { not_found: 404, conflict: 409, unavailable: 503, limit: 413 }[err.code as string] ?? 400;
      return c.json({ error: err.message, code: err.code, saved }, status as 400);
    }
    throw err;
  }
  return c.json({ saved });
});

// Metric results are open like the dashboard; creating, editing and deleting
// definitions needs the editor secret.
const gateMetricWrites: MiddlewareHandler = async (c, next) => {
  if (c.req.method === 'GET') return next();
  if (!editorSecret()) return c.json({ error: 'Editing is disabled: set HUB_SECRET' }, 403);
  if (!isEditorRequest(c)) return c.json({ error: 'Sign in to the editor first' }, 401);
  await next();
};
app.use('/api/metrics', gateMetricWrites);
app.use('/api/metrics/*', gateMetricWrites);
registerMetricsRoutes(app, {
  readPool: getMetricsPool,
  writePool: getPool,
  liveSessionKey: () => getTelemetryState().sessionKey,
});

app.get('/api/strategy', (c) => {
  const rt = getRuntime();
  if (!rt) return c.json({ error: 'pipeline not started' }, 503);
  return c.json(rt.pipeline.strategy.snapshot());
});

app.get('/api/race-state', async (c) => {
  const conn = createCommandConnection();
  const raw = await conn.get('hub:race-state:latest');
  if (!raw) return c.json(getSnapshot()); // fallback to in-memory if no KV yet
  return c.json(JSON.parse(raw));
});

app.get('/api/fuel-model', async (c) => {
  const state = getSnapshot();
  const sessionId = state.session?.sessionId;
  if (!sessionId) return c.json(null, 404);
  const conn = createCommandConnection();
  const raw = await conn.get(`hub:fuel-model:${sessionId}`);
  if (!raw) return c.json(null, 404);
  return c.json(JSON.parse(raw));
});

app.get('/api/tire-model', async (c) => {
  const state = getSnapshot();
  const sessionId = state.session?.sessionId;
  if (!sessionId) return c.json(null, 404);
  const conn = createCommandConnection();
  const raw = await conn.get(`hub:tire-model:${sessionId}`);
  if (!raw) return c.json(null, 404);
  return c.json(JSON.parse(raw));
});

app.get('/api/events/recent', async (c) => {
  const state = getSnapshot();
  const sessionId = state.session?.sessionId;
  if (!sessionId) return c.json([]);
  const conn = createCommandConnection();
  const entries = await conn.lrange(`hub:events:ring:${sessionId}`, 0, 19);
  return c.json(entries.map((e: string) => JSON.parse(e)));
});

export default app;
