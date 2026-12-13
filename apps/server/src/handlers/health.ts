import type { RequestHandler } from 'express';

const REDIS_PING_TIMEOUT_MS = 1_000;

/** 503 when Redis is unreachable: without it no telemetry arrives and no camera command can be sent. */
export const getHealth: RequestHandler = async (req, res) => {
  const redisUp = await req.app.redis.ping(REDIS_PING_TIMEOUT_MS);

  res.status(redisUp ? 200 : 503).json({ status: redisUp ? 'ok' : 'degraded', redis: redisUp ? 'up' : 'down' });
};
