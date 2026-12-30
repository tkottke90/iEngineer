import type { NamespacedLogger } from '@tkottke90/logger';
import type { ClientDao } from '../dao/clients.dao.js';
import { HTTPError } from '../errors/http.js';

const MAX_LOAD_RETRY_MS = 60_000;

/** The registry could not write to PostgreSQL; the message reaches the client. */
export class ClientError extends HTTPError {
  override readonly expose = true;
  constructor(message: string) {
    super(message, 503);
    this.name = 'ClientError';
    this.metadata = { code: 'unavailable' };
  }
}

/**
 * Which user each desktop client is registered to (Docs/Specs/iracing-account-link.md §3). The session path asks
 * `ownerOf`, which reads only memory, so PostgreSQL stays off the live path. Writes go to PostgreSQL first and reach
 * memory only after they succeed.
 */
export class ClientRegistry {
  readonly #owners = new Map<string, number>();
  private loadTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private readonly dao: Pick<
      ClientDao,
      'findAll' | 'register' | 'removeOwned' | 'removeAndRemember' | 'isRemoved' | 'clearRemoval'
    >,
    private readonly logger: NamespacedLogger,
  ) {}

  /** The user the client is registered to, or null. */
  ownerOf(clientId: string): number | null {
    return this.#owners.get(clientId) ?? null;
  }

  /** The clients registered to the user. */
  clientsOf(userId: number): string[] {
    return [...this.#owners].flatMap(([clientId, owner]) => (owner === userId ? [clientId] : []));
  }

  /** Replaces memory with what PostgreSQL holds. */
  async load(): Promise<void> {
    const rows = await this.dao.findAll();
    this.#owners.clear();
    for (const row of rows) this.#owners.set(row.clientId, row.userId);
  }

  /** Loads, retrying with backoff while PostgreSQL is down. Until then no client is known, so nothing links. */
  async start(attempt = 0): Promise<void> {
    if (this.stopped) return;
    try {
      await this.load();
    } catch (err) {
      if (this.stopped) return;
      const retryMs = Math.min(MAX_LOAD_RETRY_MS, 2_000 * 2 ** attempt);
      this.logger.warn('Loading desktop clients failed; retrying', { error: String(err), retryMs });
      this.loadTimer = setTimeout(() => void this.start(attempt + 1), retryMs);
      this.loadTimer.unref?.();
      return;
    }
    this.logger.info('Desktop clients loaded', { clients: this.#owners.size });
  }

  stop(): void {
    this.stopped = true;
    if (this.loadTimer) clearTimeout(this.loadTimer);
  }

  /** Registers the client to the user, moving it from anyone who had it, with its Redis password's hash and its version, if any. */
  async register(
    clientId: string,
    userId: number,
    redisPasswordHash: string | null = null,
    clientVersion: string | null = null,
  ): Promise<void> {
    try {
      await this.dao.register(clientId, userId, redisPasswordHash, clientVersion);
    } catch (error) {
      this.logger.warn('A desktop client could not be registered', {
        clientId,
        error: String(error),
      });
      throw new ClientError('The client could not be registered: the database is unavailable');
    }
    this.#owners.set(clientId, userId);
  }

  /** Removes the client if this user owns it; anyone else's request changes nothing. True when it was removed. */
  unregister(clientId: string, userId: number): Promise<boolean> {
    return this.drop(clientId, userId, () => this.dao.removeOwned(clientId, userId));
  }

  /** `unregister` for a removal on the web: the client stays out until someone signs in on it again. */
  remove(clientId: string, userId: number): Promise<boolean> {
    return this.drop(clientId, userId, () => this.dao.removeAndRemember(clientId, userId));
  }

  /** Whether the user removed the client on the web and nobody has signed in on it since. */
  async isRemoved(clientId: string, userId: number): Promise<boolean> {
    try {
      return await this.dao.isRemoved(clientId, userId);
    } catch (error) {
      this.logger.warn('A client removal could not be read', { clientId, error: String(error) });
      throw new ClientError('The client could not be registered: the database is unavailable');
    }
  }

  async clearRemoval(clientId: string, userId: number): Promise<void> {
    try {
      await this.dao.clearRemoval(clientId, userId);
    } catch (error) {
      this.logger.warn('A client removal could not be cleared', { clientId, error: String(error) });
      throw new ClientError('The client could not be registered: the database is unavailable');
    }
  }

  private async drop(
    clientId: string,
    userId: number,
    write: () => Promise<boolean>,
  ): Promise<boolean> {
    let removed: boolean;
    try {
      removed = await write();
    } catch (error) {
      this.logger.warn('A desktop client could not be unregistered', {
        clientId,
        error: String(error),
      });
      throw new ClientError('The client could not be unregistered: the database is unavailable');
    }
    if (this.#owners.get(clientId) === userId) this.#owners.delete(clientId);
    return removed;
  }
}
