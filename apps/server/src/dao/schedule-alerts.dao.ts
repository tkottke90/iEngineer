import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

type AlertsCollection = Db['orm']['public']['ScheduleAlerts'];
export type ScheduleAlertRow = RowOf<AlertsCollection>;

export type AlertKind = 'turn' | 'early_pit' | 'handover';

export interface NewAlert {
  scheduleId: number;
  userId: number;
  kind: AlertKind;
  slots: number[];
  /** The turn's start as the message announces it. */
  start: Date;
  channelId: string;
}

/** The alerts sent about schedules' turns (Docs/Specs/discord-schedule-alerts.md §6). */
export class ScheduleAlertsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): ScheduleAlertsDao {
    return new ScheduleAlertsDao(db);
  }

  private get collection(): AlertsCollection {
    return this.db.orm.public.ScheduleAlerts;
  }

  /** A schedule's alerts, oldest first. */
  ofSchedule(scheduleId: number): Promise<ScheduleAlertRow[]> {
    return Promise.resolve(
      this.collection
        .where({ scheduleId })
        .orderBy([(a) => a.id.asc()])
        .all(),
    );
  }

  findById(id: number): Promise<ScheduleAlertRow | null> {
    return this.collection.first({ id });
  }

  /**
   * Writes the alert before its message is posted. `attempts` 0 and no `sentAt` is a post in flight: one cut short by a
   * restart stays so and is never posted again.
   */
  claim({ start, ...alert }: NewAlert): Promise<ScheduleAlertRow> {
    return this.collection.create({ ...alert, announcedStart: start, shownStart: start });
  }

  async markSent(id: number, messageId: string, at: Date): Promise<void> {
    await this.collection.where({ id }).update({ messageId, sentAt: at });
  }

  /** A post failed: `attempts` is how many have, and at the limit it is not tried again. */
  async markFailed(id: number, attempts: number): Promise<void> {
    await this.collection.where({ id }).update({ attempts });
  }

  /** What the message now shows as the turn's start. */
  async markShown(id: number, start: Date, at: Date): Promise<void> {
    await this.collection.where({ id }).update({ shownStart: start, shownAt: at });
  }

  async markReplaced(id: number, at: Date): Promise<void> {
    await this.collection.where({ id }).update({ replacedAt: at });
  }

  /** Records the acknowledgement; false when it already has one. */
  async ack(id: number, at: Date): Promise<boolean> {
    const updated = await this.collection
      .where({ id })
      .where((a) => a.ackedAt.isNull())
      .update({ ackedAt: at });
    return updated !== null;
  }
}
