import { createHash, randomBytes } from 'node:crypto';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { Redis } from 'ioredis';
import { HTTPError } from '../errors/http.js';

/**
 * What a racing client may do in Redis (Docs/Specs/client-redis-credentials.md): XADD telemetry and events, SETEX its
 * presence, read the live stream's backlog, SUBSCRIBE camera:command, PUBLISH camera:ack, and use its own three OBS
 * channels (Docs/Specs/contracts/obs.md). Nothing under `hub:*`. The shared `iracing-client` user in
 * infra/redis/start.sh has the same rules with `*` for the id; a test keeps the two in step.
 */
export function clientAclRules(clientId: string): string[] {
  return [
    'resetkeys',
    'resetchannels',
    '-@all',
    '+ping',
    '+auth',
    '+hello',
    '+client|setinfo',
    '+client|setname',
    '~iracing:*',
    '+xadd',
    '+setex',
    '+set',
    '+xpending',
    `(+subscribe +unsubscribe &camera:command &obs:command:${clientId})`,
    `(+publish &camera:ack &obs:state:${clientId} &obs:ack:${clientId})`,
  ];
}

/** The id is written into ACL rules, so it must hold nothing a rule pattern reads as syntax. */
const SAFE_CLIENT_ID = /^[A-Za-z0-9-]+$/;

const PREFIX = 'client-';
const MAX_RETRY_MS = 60_000;

/** The Redis user of a client. */
export function usernameOf(clientId: string): string {
  return `${PREFIX}${clientId}`;
}

/** A fresh password (32 random bytes, base64url) and the SHA-256 (hex) Redis accepts in its place. */
export function issue(): { password: string; hash: string } {
  const password = randomBytes(32).toString('base64url');
  return { password, hash: createHash('sha256').update(password).digest('hex') };
}

/** Redis would not create the client's user; the client retries. */
export class CredentialsError extends HTTPError {
  override readonly expose = true;
  constructor() {
    super('Redis credentials could not be issued', 503);
    this.name = 'CredentialsError';
    this.metadata = { code: 'unavailable' };
  }
}

type Command = (string | number)[];

export interface ClientCredentialsDeps {
  /** The server's command connection; its user may run ACL commands. */
  redis: Pick<Redis, 'call' | 'pipeline' | 'on' | 'off'>;
  /** Every registered client's password hash (`ClientDao.findAllWithHashes`). */
  hashes: () => Promise<{ clientId: string; hash: string }[]>;
  logger: NamespacedLogger;
  /**
   * The server's version and where Redis keeps the one it last ran (Docs/Specs/release-deployment.md §2). When they
   * differ, every client's stored password is cleared before the first rebuild, so each client's user is deleted, its
   * connection closed, and it must register again, which tells it this server's version.
   */
  version?: { current: string; key: string; clearHashes: () => Promise<number> };
}

/**
 * One Redis user per registered client (Docs/Specs/client-redis-credentials.md §1). Users made with `ACL SETUSER`
 * live only in Redis's memory, so `rebuild` restores them from the stored hashes at start and after every reconnect,
 * and removes `client-*` users nobody has registered.
 */
export class ClientCredentials {
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private versionCheck: Promise<void> | undefined;
  private readonly onReady = () => void this.rebuild().catch(() => undefined);

  constructor(private readonly deps: ClientCredentialsDeps) {}

  /** Creates or replaces the client's user with this password. */
  async apply(clientId: string, password: string): Promise<void> {
    if (!SAFE_CLIENT_ID.test(clientId)) throw new CredentialsError();
    try {
      await this.deps.redis.call(
        'ACL',
        'SETUSER',
        usernameOf(clientId),
        'reset',
        'on',
        `>${password}`,
        ...clientAclRules(clientId),
      );
    } catch (error) {
      this.deps.logger.warn('A client Redis user could not be set', {
        clientId,
        error: String(error),
      });
      throw new CredentialsError();
    }
  }

  /** Deletes the client's user; Redis closes its connections. A failure is logged and left to the next rebuild. */
  async revoke(clientId: string): Promise<void> {
    try {
      await this.deps.redis.call('ACL', 'DELUSER', usernameOf(clientId));
    } catch (error) {
      this.deps.logger.warn('A client Redis user could not be deleted', {
        clientId,
        error: String(error),
      });
    }
  }

  /**
   * Runs once, before the first rebuild. A key that is missing is a first start (nothing is connected), so the version is
   * recorded and nothing else happens. The new version is recorded only after the hashes are cleared, so a failure
   * here runs the check again on the next attempt.
   */
  private checkVersion(): Promise<void> {
    // `start` and the first `ready` both rebuild at once; they share one check. A failure is not kept, so the next
    // attempt checks again.
    this.versionCheck ??= this.runVersionCheck().catch((error: unknown) => {
      this.versionCheck = undefined;
      throw error;
    });
    return this.versionCheck;
  }

  private async runVersionCheck(): Promise<void> {
    const version = this.deps.version;
    if (!version) return;
    const stored = (await this.deps.redis.call('GET', version.key)) as string | null;
    if (stored !== null && stored !== version.current) {
      const cleared = await version.clearHashes();
      this.deps.logger.info('Server version changed; clients must register again', {
        from: stored,
        to: version.current,
        clients: cleared,
      });
    }
    if (stored !== version.current) await this.deps.redis.call('SET', version.key, version.current);
  }

  /** Restores every registered client's user from its hash, then deletes `client-*` users with no registration. */
  async rebuild(): Promise<void> {
    try {
      await this.checkVersion();
      // An id that could widen its own rules gets no user; registration only accepts UUIDs, so this is a bad row.
      const hashes = (await this.deps.hashes()).filter(({ clientId }) =>
        SAFE_CLIENT_ID.test(clientId),
      );
      const restore: Command[] = hashes.map(({ clientId, hash }) => [
        'acl',
        'SETUSER',
        usernameOf(clientId),
        'reset',
        'on',
        `#${hash}`,
        ...clientAclRules(clientId),
      ]);
      const results = (await this.deps.redis.pipeline([...restore, ['acl', 'USERS']]).exec()) ?? [];
      const failed = results.find(([err]) => err);
      if (failed) throw failed[0];

      const users = (results[results.length - 1]?.[1] ?? []) as string[];
      const registered = new Set(hashes.map(({ clientId }) => usernameOf(clientId)));
      const stale = users.filter((u) => u.startsWith(PREFIX) && !registered.has(u));
      if (stale.length)
        await this.deps.redis.pipeline(stale.map((u) => ['acl', 'DELUSER', u])).exec();
      this.deps.logger.info('Client Redis users rebuilt', {
        clients: hashes.length,
        removed: stale.length,
      });
    } catch (error) {
      this.deps.logger.warn('Rebuilding client Redis users failed', { error: String(error) });
      throw error;
    }
  }

  /** Rebuilds now, retrying with backoff until it works, and again after every reconnect. */
  async start(attempt = 0): Promise<void> {
    if (this.stopped) return;
    if (attempt === 0) this.deps.redis.on('ready', this.onReady);
    try {
      await this.rebuild();
    } catch {
      if (this.stopped) return;
      const retryMs = Math.min(MAX_RETRY_MS, 2_000 * 2 ** attempt);
      this.retryTimer = setTimeout(() => void this.start(attempt + 1), retryMs);
      this.retryTimer.unref?.();
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.deps.redis.off('ready', this.onReady);
  }
}
