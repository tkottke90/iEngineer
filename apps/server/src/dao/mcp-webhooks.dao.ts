import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

export type McpWebhookRow = RowOf<Db['orm']['public']['McpWebhooks']>;

export interface NewMcpWebhook {
  tokenId: number;
  url: string;
  secret: string;
  types: string[];
}

/** Agents' event webhooks (Docs/Specs/mcp-server.md, Webhooks), one per token. */
export class McpWebhooksDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): McpWebhooksDao {
    return new McpWebhooksDao(db);
  }

  async list(): Promise<McpWebhookRow[]> {
    return [...(await this.db.orm.public.McpWebhooks.all())];
  }

  find(tokenId: number): Promise<McpWebhookRow | null> {
    return this.db.orm.public.McpWebhooks.first({ tokenId });
  }

  /** Replaces the token's webhook, forgetting how the old one fared. */
  async set(webhook: NewMcpWebhook): Promise<McpWebhookRow> {
    return this.db.transaction(async (tx) => {
      // The token's row is locked, so two sets at once cannot both insert.
      await tx.orm.public.McpTokens.where({ id: webhook.tokenId }).forNoKeyUpdate().first();
      await tx.orm.public.McpWebhooks.where({ tokenId: webhook.tokenId }).delete();
      return tx.orm.public.McpWebhooks.create(webhook);
    });
  }

  async delete(tokenId: number): Promise<boolean> {
    return (await this.db.orm.public.McpWebhooks.where({ tokenId }).delete()) !== null;
  }

  async delivered(tokenId: number, at: Date, status: string): Promise<void> {
    await this.db.orm.public.McpWebhooks.where({ tokenId }).update({
      lastDeliveryAt: at,
      lastStatus: status,
    });
  }
}
