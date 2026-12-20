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

  /**
   * Sets the `schedule` bindings of a linked subsession (Docs/Specs/schedule-session-link.md §2): `wanted` users get
   * every recorded session of the base, with their car; any other `schedule` binding on the base goes. One write, so
   * a reader never sees half of it. Sessions not recorded yet get their rows at the next call.
   */
  async syncSchedule(
    base: string,
    wanted: readonly { userId: number; carIdx: number | null }[],
  ): Promise<void> {
    const pattern = `${base}:%`;
    const users = JSON.stringify(wanted.map((w) => ({ user_id: w.userId, car_idx: w.carIdx })));
    await this.db.transaction(async (tx) => {
      await tx.execute(
        tx.raw.sql`DELETE FROM user_sessions u
          WHERE u.source = 'schedule' AND u.session_key LIKE ${pattern}
            AND NOT EXISTS (
              SELECT 1 FROM jsonb_to_recordset(${users}::jsonb) AS m(user_id int, car_idx int)
              WHERE m.user_id = u.user_id
            )`
          .affectedCount()
          .build(),
      );
      await tx.execute(
        tx.raw.sql`INSERT INTO user_sessions (user_id, session_key, source, car_idx)
          SELECT m.user_id, s.session_key, 'schedule', m.car_idx
          FROM jsonb_to_recordset(${users}::jsonb) AS m(user_id int, car_idx int)
          CROSS JOIN sessions s WHERE s.session_key LIKE ${pattern}
          ON CONFLICT (user_id, session_key, source) DO UPDATE SET car_idx = EXCLUDED.car_idx`
          .affectedCount()
          .build(),
      );
    });
  }
}
