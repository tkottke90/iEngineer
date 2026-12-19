import type { RequestHandler } from 'express';

const REDIS_PING_TIMEOUT_MS = 1_000;
const POSTGRES_PING_TIMEOUT_MS = 1_000;

/**
 * 503 when Redis is unreachable: without it no telemetry arrives and no camera command can be sent. A PostgreSQL
 * problem is only "degraded", as in the hub: live analysis continues and persistence is queued or dropped, as the
 * queue's stats report.
 */
export const getHealth: RequestHandler = async (req, res) => {
  const [redisUp, postgresUp] = await Promise.all([
    req.app.redis.ping(REDIS_PING_TIMEOUT_MS),
    req.app.persistence.ping(POSTGRES_PING_TIMEOUT_MS),
  ]);

  res.status(redisUp ? 200 : 503).json({
    status: redisUp && postgresUp ? 'ok' : 'degraded',
    redis: redisUp ? 'up' : 'down',
    postgres: postgresUp ? 'up' : 'down',
    persistence: req.app.persistence.stats(),
    // Live sessions, the event loop's delay and each session's handling time (Docs/Specs/concurrent-sessions.md §1).
    sessions: req.app.sessions.stats(),
  });
};
