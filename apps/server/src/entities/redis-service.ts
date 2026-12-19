import { Redis, type RedisOptions } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';

export type RedisFactory = (url: string, options: RedisOptions) => Redis;

export interface RedisServiceOptions {
  url: string;
  maxRetryDelayMs: number;
}

/**
 * Retry forever, doubling up to the cap: a Redis outage must never stop the server. ioredis counts attempts from 1,
 * so the first retry waits 2 s, as the hub's does.
 */
export function retryDelay(attempt: number, maxDelayMs: number): number {
  return Math.min(1000 * 2 ** attempt, maxDelayMs);
}

/**
 * Owns every Redis connection the server opens. `command` serves non-blocking commands; anything that blocks
 * (`XREADGROUP BLOCK`) or subscribes needs its own connection from `duplicate()`, so it cannot stall the others.
 */
export class RedisService {
  readonly command: Redis;
  private readonly connections: Redis[] = [];

  constructor(
    options: RedisServiceOptions,
    private readonly logger: NamespacedLogger,
    factory: RedisFactory = (url, opts) => new Redis(url, opts),
  ) {
    this.command = factory(options.url, {
      retryStrategy: (attempt) => {
        const delayMs = retryDelay(attempt, options.maxRetryDelayMs);
        this.logger.warn('Redis reconnecting', { attempt, delayMs });
        return delayMs;
      },
    });
    this.track('command', this.command);
  }

  /** A new connection with the same options, closed by `close()`. */
  duplicate(purpose: string): Redis {
    const conn = this.command.duplicate();
    this.track(purpose, conn);
    return conn;
  }

  ready(): boolean {
    return this.command.status === 'ready';
  }

  /** True when Redis answers PING within the timeout. */
  async ping(timeoutMs: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });

    try {
      return await Promise.race([this.command.ping().then((reply) => reply === 'PONG'), timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.connections.map((conn) => conn.quit()));
  }

  private track(purpose: string, conn: Redis) {
    this.connections.push(conn);

    conn.on('ready', () => this.logger.info('Redis connected', { purpose }));
    conn.on('end', () => this.logger.debug('Redis connection closed', { purpose }));
    // ioredis emits connection failures as 'error' and keeps retrying; an unhandled 'error' would crash the process.
    conn.on('error', (err: Error) =>
      this.logger.debug('Redis connection error', { purpose, error: err.message }),
    );
  }
}
