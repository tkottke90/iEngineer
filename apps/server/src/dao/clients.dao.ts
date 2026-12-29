import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

type ClientsCollection = Db['orm']['public']['Clients'];
export type ClientRow = RowOf<ClientsCollection>;

/**
 * Desktop clients and the users they are registered to (Docs/Specs/iracing-account-link.md). Not a `BaseDao`: the key
 * is the client's own id, not a numeric one.
 */
export class ClientDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): ClientDao {
    return new ClientDao(db);
  }

  private get collection(): ClientsCollection {
    return this.db.orm.public.Clients;
  }

  async findAll(): Promise<ClientRow[]> {
    return await this.collection.all();
  }

  /** The user's clients, newest registration first (Docs/Specs/preferences.md §1). */
  async findByUser(userId: number): Promise<ClientRow[]> {
    return await this.collection
      .where((c) => c.userId.eq(userId))
      .orderBy([(c) => c.registeredAt.desc(), (c) => c.clientId.asc()])
      .all();
  }

  /** Records that these clients were seen at `at`, in one statement. */
  async touchLastSeen(clientIds: readonly string[], at: Date): Promise<void> {
    if (clientIds.length === 0) return;
    await this.collection.where((c) => c.clientId.in(clientIds)).updateAll({ lastSeenAt: at });
  }

  /** Every client with a Redis password, for rebuilding their Redis users (Docs/Specs/client-redis-credentials.md). */
  async findAllWithHashes(): Promise<{ clientId: string; hash: string }[]> {
    const rows = await this.collection.all();
    return rows
      .filter((r) => r.redisPasswordHash !== null)
      .map((r) => ({ clientId: r.clientId, hash: r.redisPasswordHash as string }));
  }

  /**
   * Forgets every client's Redis password, so the next rebuild deletes their users and each client must register again
   * (Docs/Specs/release-deployment.md §2). Returns how many clients had one.
   */
  async clearRedisPasswordHashes(): Promise<number> {
    const ids = (await this.findAllWithHashes()).map((c) => c.clientId);
    if (ids.length === 0) return 0;
    await this.collection.where((c) => c.clientId.in(ids)).updateAll({ redisPasswordHash: null });
    return ids.length;
  }

  /**
   * Registers the client to the user, moving it from anyone who had it, with the hash of its new Redis password (null
   * when the server issues none) and the version it sent (null when unknown).
   */
  register(
    clientId: string,
    userId: number,
    redisPasswordHash: string | null = null,
    clientVersion: string | null = null,
  ): Promise<ClientRow> {
    const registeredAt = new Date();
    return this.collection.upsert({
      create: { clientId, userId, registeredAt, redisPasswordHash, clientVersion },
      update: { userId, registeredAt, redisPasswordHash, clientVersion },
      conflictOn: { clientId },
    });
  }

  /**
   * As `removeOwned`, and remembers the removal in the same transaction, so the app cannot register itself again
   * (Docs/Specs/contracts/desktop-identity.md). True when a row went.
   */
  removeAndRemember(clientId: string, userId: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      if ((await tx.orm.public.Clients.where({ clientId, userId }).delete()) === null) return false;
      const removedAt = new Date();
      await tx.orm.public.ClientRemovals.upsert({
        create: { clientId, userId, removedAt },
        update: { removedAt },
        conflictOn: { clientId, userId },
      });
      return true;
    });
  }

  async isRemoved(clientId: string, userId: number): Promise<boolean> {
    return (await this.db.orm.public.ClientRemovals.first({ clientId, userId })) !== null;
  }

  async clearRemoval(clientId: string, userId: number): Promise<void> {
    await this.db.orm.public.ClientRemovals.where({ clientId, userId }).delete();
  }

  /** Removes the client only if this user owns it; true when a row went. */
  async removeOwned(clientId: string, userId: number): Promise<boolean> {
    return (await this.collection.where({ clientId, userId }).delete()) !== null;
  }
}
