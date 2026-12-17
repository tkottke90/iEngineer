import { Router, type Request, type RequestHandler } from 'express';
import { MetricError, type MetricTarget } from '../types/metrics.js';
import type { MetricInput } from '../entities/metrics/store.js';
import {
  accessDepsOf,
  carList,
  requireSession,
  sessionAccess,
  viewerOf,
  type Viewer
} from '../entities/session-access.js';

/** Sessions listed when `?limit=` is absent or not a number, as in the hub. */
const DEFAULT_SESSION_LIMIT = 30;

export interface MetricsRouterDeps {
  requireUser: RequestHandler;
}

function parseId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new MetricError('invalid', 'bad metric id');
  return id;
}

/** The body's metric fields; validation of their values is the store's. */
function body(req: Request): MetricInput {
  const json: unknown = req.body;
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new MetricError('invalid', 'body must be a JSON object');
  }
  const o = json as Record<string, unknown>;
  return {
    name: o.name,
    description: o.description,
    definition: o.definition,
    exposed: o.exposed,
    slug: o.slug
  };
}

/**
 * `/api/v1/metrics` (Docs/Specs/contracts/metrics-api.md), signed-in users only. Nothing here touches the live path:
 * a database problem answers 503 and affects nothing else. Errors are MetricErrors, rendered by error_middleware.
 */
export function createMetricsRouter({ requireUser }: MetricsRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  // Before the /:id routes, so "sessions" is never read as an id.
  // Only the caller's sessions (Docs/Specs/session-bindings.md §4); the live one only when they are bound to it.
  router.get('/sessions', async (req, res) => {
    const limit = Number(req.query.limit) || DEFAULT_SESSION_LIMIT;
    const user = req.user as Viewer;
    res.json({
      live: await liveFor(req, user),
      sessions: await req.app.metrics.sessions(limit, viewerOf(user, req.app.config))
    });
  });

  router.get('/sessions/:key/targets', async (req, res) => {
    await requireSession(req, req.params.key);
    res.json(await req.app.metrics.targets(req.params.key));
  });

  router.get('/sessions/:key/cars/:carIdx/drivers', async (req, res) => {
    await requireSession(req, req.params.key);
    const carIdx = Number(req.params.carIdx);
    if (!Number.isInteger(carIdx) || carIdx < 0) throw new MetricError('invalid', 'car must be an integer');
    res.json({
      sessionKey: req.params.key,
      carIdx,
      drivers: await req.app.metrics.drivingTime(req.params.key, carIdx)
    });
  });

  router.get('/', async (req, res) => {
    res.json({ metrics: await req.app.metrics.list() });
  });

  router.get('/:id/evaluate', async (req, res) => {
    const id = parseId(req);
    const session = typeof req.query.session === 'string' ? req.query.session : undefined;
    const sessionKey = session ?? (await defaultSession(req));
    if (!sessionKey) throw new MetricError('invalid', 'no session: pass ?session=');
    const access = await requireSession(req, sessionKey);

    const target: MetricTarget = {};
    const car = req.query.car;
    if (car !== undefined) {
      const n = Number(car);
      if (car === '' || typeof car !== 'string' || !Number.isInteger(n)) {
        throw new MetricError('invalid', 'car must be an integer');
      }
      target.carIdx = n;
    }
    if (typeof req.query.driver === 'string') target.driverId = req.query.driver;

    const metric = await req.app.metrics.get(id);
    res.json({
      metricId: metric.id,
      sessionKey,
      target,
      ...(await req.app.metrics.evaluate(metric, sessionKey, target, carList(access.cars)))
    });
  });

  router.post('/', async (req, res) => {
    res.status(201).json(await req.app.metrics.create(body(req)));
  });

  router.put('/:id', async (req, res) => {
    const id = parseId(req);
    res.json(await req.app.metrics.update(id, body(req)));
  });

  router.delete('/:id', async (req, res) => {
    await req.app.metrics.delete(parseId(req));
    res.status(204).end();
  });

  router.post('/:id/clone', async (req, res) => {
    res.status(201).json(await req.app.metrics.clone(parseId(req)));
  });

  return router;
}

/** The live session's key when the caller may see it, else null. */
async function liveFor(req: Request, user: Viewer): Promise<string | null> {
  const live = req.app.metrics.liveSessionKey();
  if (!live) return null;
  return (await sessionAccess(user, live, accessDepsOf(req))).visible ? live : null;
}

/** With no `?session=`: the live session if the caller may see it, else their newest session. */
async function defaultSession(req: Request): Promise<string | null> {
  const user = req.user as Viewer;
  const live = await liveFor(req, user);
  if (live) return live;
  const [newest] = await req.app.metrics.sessions(1, viewerOf(user, req.app.config));
  return newest?.sessionKey ?? null;
}
