import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

type DiscordBotsCollection = Db['orm']['public']['DiscordBots'];
export type DiscordBotRow = RowOf<DiscordBotsCollection>;

/** What connecting a bot stores: its application, as Discord reports it for the token, and the sealed token. */
export interface DiscordBotConnection {
  applicationId: string;
  publicKey: string;
  tokenEncrypted: string;
  botName: string;
}

/**
 * Each user's own Discord bot (Docs/Specs/discord-core.md §1). Not a `BaseDao`: the key is the user's id. Times are set
 * here, so the service and its tests never pass `updatedAt`.
 */
export class DiscordBotsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): DiscordBotsDao {
    return new DiscordBotsDao(db);
  }

  private get collection(): DiscordBotsCollection {
    return this.db.orm.public.DiscordBots;
  }

  findByUser(userId: number): Promise<DiscordBotRow | null> {
    return this.collection.first({ userId });
  }

  findByApplication(applicationId: string): Promise<DiscordBotRow | null> {
    return this.collection.first({ applicationId });
  }

  /**
   * Connects the user's bot, or replaces its token. The same application keeps its destination, endpoint check and test;
   * another application starts over, since none of them carry across. Either way a rejected token is forgotten.
   * A second user connecting an application already connected fails on the unique key.
   */
  async connect(userId: number, bot: DiscordBotConnection): Promise<DiscordBotRow> {
    const now = new Date();
    const existing = await this.findByUser(userId);
    const fresh = {
      guildId: null,
      channelId: null,
      endpointVerifiedAt: null,
      postError: null,
      postErrorAt: null,
      testNonce: null,
      testMessageId: null,
      testSentAt: null,
      confirmedAt: null,
      confirmedById: null,
      confirmedByName: null,
    };
    const update = {
      ...bot,
      tokenRejectedAt: null,
      updatedAt: now,
      ...(existing?.applicationId === bot.applicationId ? {} : fresh),
    };
    return this.collection.upsert({
      create: { userId, ...bot, createdAt: now, updatedAt: now },
      update,
      conflictOn: { userId },
    });
  }

  /** Resolves to the deleted row, or null when the user had none. */
  delete(userId: number): Promise<DiscordBotRow | null> {
    return this.collection.where({ userId }).delete();
  }

  setDestination(
    userId: number,
    guildId: string,
    channelId: string,
  ): Promise<DiscordBotRow | null> {
    return this.update(userId, { guildId, channelId });
  }

  markEndpointVerified(userId: number, at = new Date()): Promise<DiscordBotRow | null> {
    return this.update(userId, { endpointVerifiedAt: at });
  }

  markTokenRejected(userId: number, at = new Date()): Promise<DiscordBotRow | null> {
    return this.update(userId, { tokenRejectedAt: at });
  }

  setPostError(userId: number, message: string, at = new Date()): Promise<DiscordBotRow | null> {
    return this.update(userId, { postError: message, postErrorAt: at });
  }

  clearPostError(userId: number): Promise<DiscordBotRow | null> {
    return this.update(userId, { postError: null, postErrorAt: null });
  }

  private update(
    userId: number,
    data: Partial<Omit<DiscordBotRow, 'userId' | 'createdAt'>>,
  ): Promise<DiscordBotRow | null> {
    return this.collection.where({ userId }).update({ ...data, updatedAt: new Date() });
  }
}
