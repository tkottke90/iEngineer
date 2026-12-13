import { Router, type Request, type RequestHandler } from 'express';
import { MetricError, type MetricTarget } from '../types/metrics.js';
import type { MetricInput } from '../entities/metrics/store.js';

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
  router.get('/sessions', async (req, res) => {
    const limit = Number(req.query.limit) || DEFAULT_SESSION_LIMIT;
    res.json({ live: req.app.metrics.liveSessionKey(), sessions: await req.app.metrics.sessions(limit) });
  });

  router.get('/sessions/:key/targets', async (req, res) => {
    res.json(await req.app.metrics.targets(req.params.key));
  });

  router.get('/sessions/:key/cars/:carIdx/drivers', async (req, res) => {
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
    const sessionKey = session ?? req.app.metrics.liveSessionKey();
    if (!sessionKey) throw new MetricError('invalid', 'no session: pass ?session=');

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
      ...(await req.app.metrics.evaluate(metric, sessionKey, target))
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
