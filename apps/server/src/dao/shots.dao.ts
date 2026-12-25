import type { ShotComputers, ShotContent } from '@iracing-engineer/types';
import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';
import { isUniqueViolation } from '../utils/sql-errors.utils.js';

export type ShotRow = RowOf<Db['orm']['public']['Shots']>;

/**
 * Each user's saved shots and chosen computers (Docs/Specs/obs-shots.md). Every query names the user, so nobody reaches
 * another's rows.
 */
export class ShotsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): ShotsDao {
    return new ShotsDao(db);
  }

  async listByUser(userId: number): Promise<ShotRow[]> {
    const rows = await this.db.orm.public.Shots.where({ userId }).all();
    return [...rows].sort((a, b) => a.id - b.id);
  }

  /** `name_taken` when another of the user's shots has the name; `missing` when `id` is not the user's. */
  async save(
    userId: number,
    id: number | null,
    name: string,
    content: ShotContent,
  ): Promise<'saved' | 'name_taken' | 'missing'> {
    const fields = { name, content: content as never, updatedAt: new Date() };
    try {
      if (id === null) {
        await this.db.orm.public.Shots.create({ userId, ...fields });
        return 'saved';
      }
      const updated = await this.db.orm.public.Shots.where({ id, userId }).update(fields);
      return updated ? 'saved' : 'missing';
    } catch (err) {
      if (isUniqueViolation(err)) return 'name_taken';
      throw err;
    }
  }

  async delete(userId: number, id: number): Promise<boolean> {
    return (await this.db.orm.public.Shots.where({ id, userId }).delete()) !== null;
  }

  async computers(userId: number): Promise<ShotComputers> {
    const row = await this.db.orm.public.ShotComputers.first({ userId });
    return { obs: row?.obsClientId ?? null, camera: row?.cameraClientId ?? null };
  }

  async sceneDelay(userId: number): Promise<number> {
    return (await this.db.orm.public.ShotComputers.first({ userId }))?.sceneDelayMs ?? 0;
  }

  async setSceneDelay(userId: number, ms: number): Promise<void> {
    await this.db.orm.public.ShotComputers.upsert({
      create: { userId, obsClientId: null, cameraClientId: null, sceneDelayMs: ms },
      update: { sceneDelayMs: ms },
      conflictOn: { userId },
    });
  }

  async setComputers(userId: number, computers: ShotComputers): Promise<void> {
    const fields = { obsClientId: computers.obs, cameraClientId: computers.camera };
    await this.db.orm.public.ShotComputers.upsert({
      create: { userId, ...fields },
      update: fields,
      conflictOn: { userId },
    });
  }
}
