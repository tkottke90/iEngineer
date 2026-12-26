import type { TriggerRuleInput } from '@iracing-engineer/types';
import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

export type TriggerRuleRow = RowOf<Db['orm']['public']['TriggerRules']>;

/** Each user's trigger rules in priority order. Every query names the user, so nobody reaches another's rows. */
export class TriggersDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): TriggersDao {
    return new TriggersDao(db);
  }

  async listByUser(userId: number): Promise<TriggerRuleRow[]> {
    const rows = await this.db.orm.public.TriggerRules.where({ userId }).all();
    return [...rows].sort((a, b) => a.position - b.position || a.id - b.id);
  }

  async add(userId: number, position: number, rule: TriggerRuleInput): Promise<void> {
    await this.db.orm.public.TriggerRules.create({ userId, position, ...fields(rule) });
  }

  /** False when `id` is not the user's. */
  async update(userId: number, id: number, rule: TriggerRuleInput): Promise<boolean> {
    return (
      (await this.db.orm.public.TriggerRules.where({ id, userId }).update(fields(rule))) !== null
    );
  }

  async setEnabled(userId: number, id: number, enabled: boolean): Promise<boolean> {
    return (
      (await this.db.orm.public.TriggerRules.where({ id, userId }).update({ enabled })) !== null
    );
  }

  async setPosition(userId: number, id: number, position: number): Promise<void> {
    await this.db.orm.public.TriggerRules.where({ id, userId }).update({ position });
  }

  async delete(userId: number, id: number): Promise<boolean> {
    return (await this.db.orm.public.TriggerRules.where({ id, userId }).delete()) !== null;
  }
}

function fields({ name, condition, shotId, mode, enabled }: TriggerRuleInput) {
  return { name, condition: condition as never, shotId, mode, enabled };
}
