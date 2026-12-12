import { BaseDao, type RowOf } from '../entities/base-dao.js';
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
}
