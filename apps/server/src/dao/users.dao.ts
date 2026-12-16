import { BaseDao, type RowOf } from '../entities/base-dao.js';
import { publicIdOf } from '../entities/public-id.js';
import type { Db } from '../prisma/db.js';

type UsersCollection = Db['orm']['public']['Users'];
export type User = RowOf<UsersCollection>;

export class UserDao extends BaseDao<UsersCollection> {
  protected get collection(): UsersCollection {
    return this.db.orm.public.Users;
  }

  findBySub(sub: string): Promise<User | null> {
    return this.collection.first({ sub });
  }

  /** The user with this OIDC subject, created with `displayName` if there is none. An existing user is left unchanged. */
  async findOrCreateBySub(sub: string, displayName: string): Promise<User> {
    const existing = await this.findBySub(sub);

    if (existing) return existing;

    // An upsert rather than a create: a page load sends several requests at once, and another one may insert this
    // user between the lookup above and here.
    return this.collection.upsert({
      create: { sub, displayName, publicId: publicIdOf(sub) },
      update: {},
      conflictOn: { sub },
    });
  }

  /** Replaces the user's groups snapshot; resolves to the updated user, or null when there is no such user. */
  setGroups(id: number, groups: readonly string[]): Promise<User | null> {
    return this.update(id, { groups: [...groups] });
  }
}
