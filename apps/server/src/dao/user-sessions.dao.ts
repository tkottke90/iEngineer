import type { Db } from '../prisma/db.js';

/** Bindings of users to sessions (Docs/Specs/session-bindings.md). Not a `BaseDao`: the key is composite. */
export class UserSessionsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): UserSessionsDao {
    return new UserSessionsDao(db);
  }

  /** The user's cars in the session, or null when the user is not bound to it. A binding without a car adds none. */
  async carsFor(userId: number, sessionKey: string): Promise<number[] | null> {
    const rows = await this.db.orm.public.UserSessions.where({ userId, sessionKey }).all();
    if (rows.length === 0) return null;
    return [...new Set(rows.map((r) => r.carIdx).filter((c): c is number => c !== null))];
  }
}
