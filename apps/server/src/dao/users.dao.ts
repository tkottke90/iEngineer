import { BaseDao, type RowOf } from '../entities/base-dao.js';
import { publicIdOf } from '../entities/public-id.js';
import type { Db } from '../prisma/db.js';
import { mergePreferences, type PreferencesPatch } from '../utils/preferences.utils.js';
import { isUniqueViolation } from '../utils/sql-errors.utils.js';

type UsersCollection = Db['orm']['public']['Users'];
export type User = RowOf<UsersCollection>;

/** What a sighting of an iRacing account did (Docs/Specs/iracing-account-link.md §4). */
export type IracingOutcome = 'linked' | 'same' | 'different' | 'taken' | 'no_user';

export type PendingReason = 'different' | 'taken';

export interface IracingAccepted {
  user: User;
  /** The account the user had before, if any. */
  before: string | null;
  /** The user the account was taken from, if any. */
  displaced: { userId: number; iracingId: string } | null;
}

/** A connected Discord account (Docs/Specs/discord-schedule-alerts.md §1). */
export interface DiscordAccount {
  id: string;
  name: string;
}

export interface IracingUnlinked {
  user: User;
  before: string | null;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Binds the user to every session their account drove in (Docs/Specs/session-bindings.md §3). `laps` and `stints` cover
 * sessions from before `car_occupancy`; a lap with `car_idx -1` has no car.
 */
async function bindByIracing(tx: Tx, userId: number, iracingId: string): Promise<void> {
  await tx.execute(
    tx.raw.sql`INSERT INTO user_sessions (user_id, session_key, source, car_idx)
      SELECT DISTINCT ${userId}::int, s.session_key, 'iracing_id', s.car_idx FROM (
        SELECT session_key, car_idx FROM car_occupancy WHERE driver_id = ${iracingId}
        UNION SELECT session_key, car_idx FROM laps WHERE driver_id = ${iracingId} AND car_idx >= 0
        UNION SELECT session_key, car_idx FROM stints WHERE driver_id = ${iracingId}
      ) s
      ON CONFLICT (user_id, session_key, source) DO NOTHING`
      .affectedCount()
      .build(),
  );
}

/** Removes the bindings the user's iRacing account made; their client's stay. */
async function unbindIracing(tx: Tx, userId: number): Promise<void> {
  await tx.execute(
    tx.raw.sql`DELETE FROM user_sessions WHERE user_id = ${userId} AND source = 'iracing_id'`
      .affectedCount()
      .build(),
  );
}

const NO_PENDING = {
  iracingPendingId: null,
  iracingPendingName: null,
  iracingPendingReason: null,
} as const;

const pending = (id: string, name: string | null, reason: PendingReason) => ({
  iracingPendingId: id,
  iracingPendingName: name,
  iracingPendingReason: reason,
});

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

  /** Sets the name the user picked, or clears it (null); resolves to the updated user, or null when there is no such user. */
  setChosenName(id: number, name: string | null): Promise<User | null> {
    return this.update(id, { chosenName: name });
  }

  /**
   * Merges a validated patch into the user's stored preferences (Docs/Specs/preferences.md §1): the row is locked, so
   * two patches at once both land. Resolves to the updated user, or null when there is no such user.
   */
  updatePreferences(id: number, patch: PreferencesPatch): Promise<User | null> {
    return this.db.transaction(async (tx) => {
      const users = tx.orm.public.Users;
      const me = await users.where({ id }).forNoKeyUpdate().first();
      if (!me) return null;
      return users
        .where({ id })
        .update({ preferences: mergePreferences(me.preferences, patch) as User['preferences'] });
    });
  }

  /** Connects the user's Discord account; `taken` when another user holds it. */
  async setDiscord(userId: number, account: DiscordAccount): Promise<'linked' | 'taken'> {
    try {
      await this.update(userId, { discordId: account.id, discordName: account.name });
      return 'linked';
    } catch (err) {
      if (isUniqueViolation(err)) return 'taken';
      throw err;
    }
  }

  async clearDiscord(userId: number): Promise<void> {
    await this.update(userId, { discordId: null, discordName: null });
  }

  /** The Discord accounts of those users who connected one, by user id. */
  async discordOf(userIds: readonly number[]): Promise<Map<number, DiscordAccount>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.collection.where((u) => u.id.in([...userIds])).all();
    return new Map(
      rows.flatMap((u) =>
        u.discordId === null
          ? []
          : [[u.id, { id: u.discordId, name: u.discordName ?? u.discordId }] as const],
      ),
    );
  }

  /** Records a signed-in browser request. Raw SQL so `updatedAt`, which the API shows, stays put. */
  async noteWebUse(id: number, at: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(
        tx.raw
          .sql`UPDATE users SET last_web_use = ${at.toISOString()}::timestamptz WHERE id = ${id}`
          .affectedCount()
          .build(),
      );
    });
  }

  /** Replaces the user's groups snapshot; resolves to the updated user, or null when there is no such user. */
  setGroups(id: number, groups: readonly string[]): Promise<User | null> {
    return this.update(id, { groups: [...groups] });
  }

  /**
   * Records that the user was seen in iRacing as `iracingId` (with the driver's `name`, when known). It links the
   * account when the user has none and nobody else owns it; otherwise it keeps what is there and leaves the sighting
   * pending. The row is locked for the decision. The unique constraint is the final judge: losing a race to another
   * user's link makes the sighting `taken`.
   */
  async noteIracing(
    userId: number,
    iracingId: string,
    name: string | null,
  ): Promise<IracingOutcome> {
    try {
      return await this.db.transaction(async (tx) => {
        const users = tx.orm.public.Users;
        const me = await users.where({ id: userId }).forNoKeyUpdate().first();
        if (!me) return 'no_user';

        if (me.iracing_id === iracingId) {
          if (name !== null && name !== me.iracingName)
            await users.where({ id: userId }).update({ iracingName: name });
          return 'same';
        }

        if (await users.first({ iracing_id: iracingId })) {
          await users.where({ id: userId }).update(pending(iracingId, name, 'taken'));
          return 'taken';
        }

        if (me.iracing_id === null) {
          await users
            .where({ id: userId })
            .update({ iracing_id: iracingId, iracingName: name, ...NO_PENDING });
          await bindByIracing(tx, userId, iracingId);
          return 'linked';
        }

        await users.where({ id: userId }).update(pending(iracingId, name, 'different'));
        return 'different';
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      await this.update(userId, pending(iracingId, name, 'taken'));
      return 'taken';
    }
  }

  /**
   * Takes the pending account: removes it from whoever has it, then links it to this user, replacing theirs. The
   * bindings by iRacing ID follow (Docs/Specs/session-bindings.md §3). Resolves to the updated user, the account the
   * user had before and the user it was taken from, or null when nothing is pending.
   */
  acceptIracing(userId: number): Promise<IracingAccepted | null> {
    return this.db.transaction(async (tx) => {
      const users = tx.orm.public.Users;
      const me = await users.where({ id: userId }).forNoKeyUpdate().first();
      if (!me?.iracingPendingId) return null;
      const taken = me.iracingPendingId;

      const owner = await users.first({ iracing_id: taken });
      const displaced =
        owner && owner.id !== userId ? { userId: owner.id, iracingId: taken } : null;
      // Cleared first: the unique constraint is checked per statement.
      await users.where({ iracing_id: taken }).update({ iracing_id: null, iracingName: null });
      if (displaced) await unbindIracing(tx, displaced.userId);
      await unbindIracing(tx, userId);
      const user = await users
        .where({ id: userId })
        .update({ iracing_id: taken, iracingName: me.iracingPendingName, ...NO_PENDING });
      await bindByIracing(tx, userId, taken);
      return user ? { user, before: me.iracing_id, displaced } : null;
    });
  }

  /**
   * Clears the user's iRacing account. The sessions it bound stay the user's (Docs/Specs/preferences.md §1); only new
   * ones stop. Resolves to the updated user and the account they had, or null when there is no such user.
   */
  unlinkIracing(userId: number): Promise<IracingUnlinked | null> {
    return this.db.transaction(async (tx) => {
      const users = tx.orm.public.Users;
      const me = await users.where({ id: userId }).forNoKeyUpdate().first();
      if (!me) return null;
      const user = await users
        .where({ id: userId })
        .update({ iracing_id: null, iracingName: null });
      return user ? { user, before: me.iracing_id } : null;
    });
  }

  /** Forgets the pending sighting; resolves to the updated user, or null when there is no such user. */
  dismissIracing(userId: number): Promise<User | null> {
    return this.update(userId, NO_PENDING);
  }
}
