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

  /** Registers the client to the user, moving it from anyone who had it. */
  register(clientId: string, userId: number): Promise<ClientRow> {
    const registeredAt = new Date();
    return this.collection.upsert({
      create: { clientId, userId, registeredAt },
      update: { userId, registeredAt },
      conflictOn: { clientId },
    });
  }

  /** Removes the client only if this user owns it; true when a row went. */
  async removeOwned(clientId: string, userId: number): Promise<boolean> {
    return (await this.collection.where({ clientId, userId }).delete()) !== null;
  }
}
