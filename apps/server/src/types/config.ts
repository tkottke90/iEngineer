import { z } from 'zod';
import { LoggerConfigSchema } from '@tkottke90/logger';

/**
 * The public origin overlay URLs are given (Docs/Specs/overlay-public-url-origin.md): an http(s) URL with no path,
 * query or fragment, kept as its origin.
 */
export const PublicUrlSchema = z
  .url()
  .refine((v) => {
    // zod runs a refine even after the url check failed, so the value may not parse.
    if (!URL.canParse(v)) return false;
    const u = new URL(v);
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      u.pathname === '/' &&
      !u.search &&
      !u.hash
    );
  }, 'publicUrl must be an http(s) origin, with no path, query or fragment')
  .transform((v) => new URL(v).origin);

/**
 * Express's `trust proxy` setting, for a server behind a reverse proxy that ends HTTPS: true, the number of proxy hops,
 * or addresses and subnets (`loopback`, `uniquelocal`, `10.0.0.0/8`, comma-separated). Without it Express takes every
 * request for plain HTTP, and the secure sign-in state cookie is silently not set (Docs/Specs/auth-redirects.md).
 */
export const TrustProxySchema = z.union([
  z.boolean(),
  z.number().int().nonnegative(),
  z.string().trim().min(1, 'trustProxy must not be empty'),
]);

export const ApiConfig = z
  .object({
    port: z.number().positive(),
    host: z.string(),
    /** Where users reach the app, e.g. https://iengineer.example.com. Unset: overlay URLs use the browser's address. */
    publicUrl: PublicUrlSchema.optional(),
    /** Unset: no proxy is trusted, Express's default. */
    trustProxy: TrustProxySchema.optional(),
  })
  .default({
    port: 3000,
    host: '127.0.0.1',
  });

/**
 * Where the app lives, for the redirects after sign-in, a failed sign-in and logout (Docs/Specs/auth-redirects.md): an
 * http(s) URL with no query or fragment; a path is allowed.
 */
export const AppUrlSchema = z.url().refine((v) => {
  // zod runs a refine even after the url check failed, so the value may not parse.
  if (!URL.canParse(v)) return false;
  const u = new URL(v);
  return (u.protocol === 'http:' || u.protocol === 'https:') && !u.search && !u.hash;
}, 'redirectUrl must be an http(s) URL with no query or fragment');

/** Agents (Docs/Specs/mcp-server.md). */
export const McpConfigSchema = z
  .object({
    /**
     * Hosts (`name` or `name:port`) a webhook may reach though their addresses are private, such as an agent service
     * on the same network; plain HTTP is allowed to these only.
     */
    webhookAllowedHosts: z.array(z.string().trim().min(1)).default([]),
  })
  .default({ webhookAllowedHosts: [] });

/** The public OIDC provider the desktop client signs in with (Docs/Specs/iracing-account-link.md §2). */
export const DesktopAuthSchema = z.object({
  /** Its issuer URL: Authentik gives each application its own, so it is not open_id_config. */
  issuer: z.url(),
  clientId: z.string().min(1),
});

export type DesktopAuth = z.infer<typeof DesktopAuthSchema>;

export const AuthConfigSchema = z
  .object({
    open_id_config: z.url().optional(),
    client: z.string().optional(),
    secret: z.string().optional(),
    callbackUrl: z.url(),
    /** The app's address, where the browser goes after signing in or out; else api.publicUrl. */
    redirectUrl: AppUrlSchema.optional(),
    /** Desktop sign-in; unset turns it off. */
    desktop: DesktopAuthSchema.optional(),
    /** The OIDC group whose members see every session and car (Docs/Specs/session-bindings.md); unset means no admins. */
    adminGroup: z.string().min(1).optional(),
  })
  .default({
    client: '',
    secret: '',
    callbackUrl: 'http://localhost:3000/api/v1/auth/code',
  });

/**
 * The Redis address racing clients connect to (Docs/Specs/client-redis-credentials.md): `redis://host[:port]` or
 * `rediss://`, with no user or password, since each client gets its own from the server.
 */
export const ClientRedisUrlSchema = z.string().refine((v) => {
  // zod runs a refine even after another check failed, so the value may not parse.
  if (!URL.canParse(v)) return false;
  const u = new URL(v);
  return (
    (u.protocol === 'redis:' || u.protocol === 'rediss:') &&
    u.hostname !== '' &&
    !u.username &&
    !u.password &&
    (u.pathname === '' || u.pathname === '/') &&
    !u.search &&
    !u.hash
  );
}, 'clientUrl must be redis://host[:port] or rediss://host[:port], with no user, password or path');

export const DatabaseConfigSchema = z
  .object({
    url: z.string(),
    name: z.string(),
    username: z.string(),
    password: z.string(),
  })
  .default({
    url: 'postgres://localhost:5432',
    name: 'iracing_engineer',
    username: '${DATABASE_USERNAME}',
    password: '${DATABASE_PASSWORD}',
  });

/**
 * Discord bots (Docs/Specs/discord-core.md §1). Without a secret key the integration is off. The key is checked by
 * `discordSecretKeyOf`, not here: at validation `${DISCORD_SECRET_KEY}` is still literal text.
 */
export const DiscordConfigSchema = z
  .object({
    /** 32 random bytes, base64, that encrypt the bot tokens: `${DISCORD_SECRET_KEY}`. */
    secretKey: z.string().optional(),
    /** The Discord application members connect their accounts through: `${DISCORD_CLIENT_ID}` and its secret. */
    oauth: z
      .object({ clientId: z.string().optional(), clientSecret: z.string().optional() })
      .optional(),
  })
  .default({});

export const RedisConfigSchema = z
  .object({
    /** Overridden by the REDIS_URL environment variable, which Docker Compose sets. */
    url: z.string(),
    maxRetryDelayMs: z.number().positive(),
    /** This server's name in the telemetry consumer groups. */
    consumerName: z.string().min(1),
    /** Prefix of the consumer groups and the server's own keys. Give a second server sharing a Redis its own. */
    keyPrefix: z.string().min(1),
    /** Where racing clients reach Redis; unset: registration issues no Redis credentials. */
    clientUrl: ClientRedisUrlSchema.optional(),
  })
  .default({
    url: 'redis://localhost:6379',
    maxRetryDelayMs: 15_000,
    consumerName: 'hub-server-1',
    keyPrefix: 'hub',
  });

export const PipelineConfigSchema = z
  .object({
    /** Extra laps of fuel added to the requirement. */
    safetyMarginLaps: z.number().nonnegative(),
    /** Seconds between per-car samples; 0 turns them off. */
    carSampleIntervalS: z.number().nonnegative(),
    /** The most sessions analysed at once; one beyond it is recorded only (Docs/Specs/concurrent-sessions.md §1). */
    maxLiveSessions: z.number().int().positive().default(100),
    /** A session with no entry for this long is ended and closed (ms). */
    idleSessionMs: z.number().int().positive().default(120_000),
    persistence: z.object({
      queueMax: z.number().int().positive(),
      /** Laps, pit stops, stints and the other boundary records the queue holds while PostgreSQL is down. */
      boundaryMax: z.number().int().positive().default(2_000),
      flushMs: z.number().int().positive(),
      sampleHz: z.number().positive(),
      retentionDays: z.number().int().positive(),
      /** How long shutdown may keep writing queued records before giving up (ms). */
      shutdownDrainMs: z.number().int().positive().default(5_000),
    }),
  })
  .default({
    safetyMarginLaps: 0.5,
    carSampleIntervalS: 5,
    maxLiveSessions: 100,
    idleSessionMs: 120_000,
    persistence: {
      queueMax: 10_000,
      boundaryMax: 2_000,
      flushMs: 1_000,
      sampleHz: 1,
      retentionDays: 30,
      shutdownDrainMs: 5_000,
    },
  });

export const LoggerConfig = LoggerConfigSchema.default({
  baseUrl: '',
  level: 'info',
  console: {
    enabled: true,
    level: 'info',
  },
  file: {
    log: {
      enabled: false,
      filename: 'log.jsonl',
      level: 'info',
    },
    error: {
      enabled: false,
      filename: 'log.jsonl',
      level: 'foobar',
    },
  },
});

export const OverlaysConfigSchema = z
  .object({
    /** Sources appended to the overlay CSP, e.g. "connect-src https://api.example.com; img-src https://cdn.example.com". */
    cspExtra: z.string().default(''),
  })
  .default({ cspExtra: '' });

const METRICS_DEFAULTS = { maxPerUser: 25 };

/** User metrics (Docs/Specs/metric-builder.md §1): every one is evaluated for each live session its owner is in. */
export const MetricsConfigSchema = z
  .object({
    maxPerUser: z.number().int().positive().default(METRICS_DEFAULTS.maxPerUser),
  })
  .default(METRICS_DEFAULTS);

export type MetricsConfig = z.infer<typeof MetricsConfigSchema>;

const EXPLORE_DEFAULTS = {
  maxSessions: 3,
  maxGroups: 2,
  maxLines: 20,
  defaultLines: 10,
  maxRows: 200,
  maxPoints: 1_000,
  timeoutMs: 30_000,
  perUser: 2,
  live: { signalMs: 2_000, sampleRefetchMs: 10_000, timeoutMs: 5_000, cacheEntries: 200 },
};

/** Live results (Docs/Specs/live-session-charts.md §2): how often the signal and the browser go, and the shared cache. */
const ExploreLiveConfigSchema = z
  .object({
    /** A live session's `explore:changed` goes out at most this often. */
    signalMs: z.number().int().positive().default(EXPLORE_DEFAULTS.live.signalMs),
    /** A live result over samples is fetched again at most this often (told to the browser). */
    sampleRefetchMs: z.number().int().positive().default(EXPLORE_DEFAULTS.live.sampleRefetchMs),
    /** The statement timeout of a query over a live session. */
    timeoutMs: z.number().int().positive().default(EXPLORE_DEFAULTS.live.timeoutMs),
    /** Results kept for the viewers who ask the same. */
    cacheEntries: z.number().int().positive().default(EXPLORE_DEFAULTS.live.cacheEntries),
  })
  .default(EXPLORE_DEFAULTS.live);

/** The Data Explorer's limits (Docs/Specs/data-explorer-view.md §2): what one query may ask for, and how long it may run. */
export const ExploreConfigSchema = z
  .object({
    maxSessions: z.number().int().positive().default(EXPLORE_DEFAULTS.maxSessions),
    maxGroups: z.number().int().positive().default(EXPLORE_DEFAULTS.maxGroups),
    maxLines: z.number().int().positive().default(EXPLORE_DEFAULTS.maxLines),
    defaultLines: z.number().int().positive().default(EXPLORE_DEFAULTS.defaultLines),
    maxRows: z.number().int().positive().default(EXPLORE_DEFAULTS.maxRows),
    maxPoints: z.number().int().positive().default(EXPLORE_DEFAULTS.maxPoints),
    timeoutMs: z.number().int().positive().default(EXPLORE_DEFAULTS.timeoutMs),
    /** Queries one user may run at once; the rest wait their turn. */
    perUser: z.number().int().positive().default(EXPLORE_DEFAULTS.perUser),
    live: ExploreLiveConfigSchema,
  })
  .default(EXPLORE_DEFAULTS);

export type ExploreConfig = z.infer<typeof ExploreConfigSchema>;

const ConfigSchema = z.object({
  api: ApiConfig,
  auth: AuthConfigSchema,
  database: DatabaseConfigSchema,
  discord: DiscordConfigSchema,
  mcp: McpConfigSchema,
  redis: RedisConfigSchema,
  pipeline: PipelineConfigSchema,
  overlays: OverlaysConfigSchema,
  explore: ExploreConfigSchema,
  metrics: MetricsConfigSchema,
  logging: LoggerConfig,
});

export default ConfigSchema;

export type AppConfig = z.infer<typeof ConfigSchema>;
