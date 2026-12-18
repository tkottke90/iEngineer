import { Router, type Request, type RequestHandler } from 'express';
import { MetricError, type MetricTarget } from '../types/metrics.js';
import type { MetricInput } from '../entities/metrics/store.js';
import { carList, requireSession, viewerOf, type Viewer } from '../entities/session-access.js';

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
    slug: o.slug
  };
}

/** The caller's id: metrics are the built-ins and their own (Docs/Specs/metric-builder.md §1). */
const callerId = (req: Request): number => (req.user as Viewer).id;

/**
 * The caller's car in a session: the one they are bound to, else the one their live membership shows; null when they
 * have none there.
 */
async function callerCar(req: Request, sessionKey: string): Promise<number | null> {
  const user = req.user as Viewer;
  const bound = await req.app.dao.userSessions.carsFor(user.id, sessionKey).catch(() => null);
  if (bound && bound.length > 0) return bound[0];
  const live = await req.app.sessionMembership.liveViewOf(user.id).catch(() => null);
  return live?.sessionKey === sessionKey ? live.carIdx : null;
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
    res.json({ metrics: await req.app.metrics.list(callerId(req)) });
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

    const metric = await req.app.metrics.get(callerId(req), id);
    // `target=mine`: the caller's own car there, as `player` reads it in their overlays. No car is no data.
    if (req.query.target === 'mine') {
      const car = await callerCar(req, sessionKey);
      if (car === null) {
        const none =
          metric.definition.shape === 'series'
            ? { points: [], partial: false, status: 'no_data' as const }
            : { value: null, samples: 0, partial: false, status: 'no_data' as const };
        res.json({ metricId: metric.id, sessionKey, target: {}, ...none });
        return;
      }
      target.carIdx = car;
    }
    res.json({
      metricId: metric.id,
      sessionKey,
      target,
      ...(await req.app.metrics.evaluate(metric, sessionKey, target, carList(access.cars)))
    });
  });

  // A built-in or one of the caller's own; anyone else's is 404.
  router.get('/:id', async (req, res) => {
    res.json(await req.app.metrics.get(callerId(req), parseId(req)));
  });

  router.post('/', async (req, res) => {
    res.status(201).json(await req.app.metrics.create(callerId(req), body(req)));
  });

  router.put('/:id', async (req, res) => {
    const id = parseId(req);
    res.json(await req.app.metrics.update(callerId(req), id, body(req)));
  });

  router.delete('/:id', async (req, res) => {
    await req.app.metrics.delete(callerId(req), parseId(req));
    res.status(204).end();
  });

  router.post('/:id/clone', async (req, res) => {
    res.status(201).json(await req.app.metrics.clone(callerId(req), parseId(req)));
  });

  return router;
}

/** The caller's own live session (Docs/Specs/concurrent-sessions.md §3), else null; unknown while Redis is down. */
async function liveFor(req: Request, user: Viewer): Promise<string | null> {
  const view = await req.app.sessionMembership.liveViewOf(user.id).catch(() => null);
  return view?.sessionKey ?? null;
}

/** With no `?session=`: the live session if the caller may see it, else their newest session. */
async function defaultSession(req: Request): Promise<string | null> {
  const user = req.user as Viewer;
  const live = await liveFor(req, user);
  if (live) return live;
  const [newest] = await req.app.metrics.sessions(1, viewerOf(user, req.app.config));
  return newest?.sessionKey ?? null;
}
