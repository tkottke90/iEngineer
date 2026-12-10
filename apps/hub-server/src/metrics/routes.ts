import type { Context, Hono } from 'hono';
import type { Pool } from 'pg';
import { evaluate, evaluateSeries } from './evaluate.js';
import { listSessions, listSessionTargets } from './queries.js';
import {
  cloneMetric,
  createMetric,
  deleteMetric,
  getMetric,
  listMetrics,
  updateMetric,
} from './store.js';
import { MetricError, isMetricError } from './types.js';
import type { MetricTarget } from './types.js';

export interface MetricsRouteDeps {
  /** Reads and evaluation: the small pool with the short statement timeout. */
  readPool: () => Pool;
  /** Writes (create, edit, delete): the shared pool. */
  writePool: () => Pool;
  /** The session the hub is receiving right now, if any. */
  liveSessionKey: () => string | null;
}

const STATUS = {
  invalid: 400,
  builtin: 403,
  not_found: 404,
  conflict: 409,
  timeout: 504,
  unavailable: 503,
} as const;

/** A metric error becomes its JSON body; anything else is a plain 503 when the database is the cause. */
function fail(c: Context, err: unknown) {
  if (isMetricError(err)) {
    return c.json({ error: err.message, code: err.code, errors: err.errors }, STATUS[err.code]);
  }
  const code = (err as { code?: string }).code ?? '';
  if (/^(08|57P|53|ECONN|ETIMEDOUT|ENOTFOUND)/.test(code)) {
    return c.json({ error: 'the database is not reachable', code: 'unavailable' }, 503);
  }
  throw err;
}

function parseId(c: Context): number | null {
  const id = Number(c.req.param('id'));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * `/api/metrics`. Reads are open like the dashboard; the caller gates writes
 * (see api.ts). None of this touches the live path: a database problem answers
 * these routes with 503 and nothing else.
 */
export function registerMetricsRoutes(app: Hono, deps: MetricsRouteDeps): void {
  app.get('/api/metrics', async (c) => {
    try {
      return c.json({ metrics: await listMetrics(deps.readPool()) });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get('/api/metrics/sessions', async (c) => {
    try {
      return c.json({
        live: deps.liveSessionKey(),
        sessions: await listSessions(deps.readPool(), Number(c.req.query('limit')) || 30),
      });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get('/api/metrics/sessions/:key/targets', async (c) => {
    try {
      return c.json(await listSessionTargets(deps.readPool(), c.req.param('key')));
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get('/api/metrics/:id/evaluate', async (c) => {
    const id = parseId(c);
    if (id === null) return c.json({ error: 'bad metric id', code: 'invalid' }, 400);
    const sessionKey = c.req.query('session') ?? deps.liveSessionKey();
    if (!sessionKey) return c.json({ error: 'no session: pass ?session=', code: 'invalid' }, 400);
    const target: MetricTarget = {};
    const car = c.req.query('car');
    if (car !== undefined) {
      const n = Number(car);
      if (car === '' || !Number.isInteger(n))
        return c.json({ error: 'car must be an integer', code: 'invalid' }, 400);
      target.carIdx = n;
    }
    const driver = c.req.query('driver');
    if (driver !== undefined) target.driverId = driver;
    try {
      const pool = deps.readPool();
      const metric = await getMetric(pool, id);
      return c.json({
        metricId: metric.id,
        sessionKey,
        target,
        ...(metric.definition.shape === 'series'
          ? await evaluateSeries(pool, sessionKey, metric.definition, target)
          : await evaluate(pool, sessionKey, metric.definition, target)),
      });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post('/api/metrics', async (c) => {
    try {
      return c.json(await createMetric(deps.writePool(), await body(c)), 201);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.put('/api/metrics/:id', async (c) => {
    const id = parseId(c);
    if (id === null) return c.json({ error: 'bad metric id', code: 'invalid' }, 400);
    try {
      return c.json(await updateMetric(deps.writePool(), id, await body(c)));
    } catch (err) {
      return fail(c, err);
    }
  });

  app.delete('/api/metrics/:id', async (c) => {
    const id = parseId(c);
    if (id === null) return c.json({ error: 'bad metric id', code: 'invalid' }, 400);
    try {
      await deleteMetric(deps.writePool(), id);
      return c.body(null, 204);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post('/api/metrics/:id/clone', async (c) => {
    const id = parseId(c);
    if (id === null) return c.json({ error: 'bad metric id', code: 'invalid' }, 400);
    try {
      return c.json(await cloneMetric(deps.writePool(), id), 201);
    } catch (err) {
      return fail(c, err);
    }
  });
}

async function body(c: Context): Promise<{
  name: unknown;
  description?: unknown;
  definition: unknown;
  exposed?: unknown;
  slug?: unknown;
}> {
  const json: unknown = await c.req.json().catch(() => null);
  if (typeof json !== 'object' || json === null) {
    throw new MetricError('invalid', 'body must be a JSON object');
  }
  const o = json as Record<string, unknown>;
  return {
    name: o.name,
    description: o.description,
    definition: o.definition,
    exposed: o.exposed,
    slug: o.slug,
  };
}
