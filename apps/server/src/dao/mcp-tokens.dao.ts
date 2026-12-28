import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

export type McpTokenRow = RowOf<Db['orm']['public']['McpTokens']>;

export interface NewMcpToken {
  userId: number;
  name: string;
  scopes: string[];
  tokenHash: string;
  expiresAt: Date;
}

/** Agent tokens (Docs/Specs/mcp-server.md). Every owner query names the user, so nobody reaches another's rows. */
export class McpTokensDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): McpTokensDao {
    return new McpTokensDao(db);
  }

  async listByUser(userId: number): Promise<McpTokenRow[]> {
    const rows = await this.db.orm.public.McpTokens.where({ userId }).all();
    return [...rows].sort((a, b) => a.id - b.id);
  }

  /** Null when the user already has `limit`. The user's row is locked, so two requests at once cannot pass it. */
  createWithin(limit: number, token: NewMcpToken): Promise<McpTokenRow | null> {
    return this.db.transaction(async (tx) => {
      await tx.orm.public.Users.where({ id: token.userId }).forNoKeyUpdate().first();
      const held = await tx.orm.public.McpTokens.where({ userId: token.userId }).all();
      if ([...held].length >= limit) return null;
      return tx.orm.public.McpTokens.create(token);
    });
  }

  async delete(userId: number, id: number): Promise<boolean> {
    return (await this.db.orm.public.McpTokens.where({ id, userId }).delete()) !== null;
  }

  findById(id: number): Promise<McpTokenRow | null> {
    return this.db.orm.public.McpTokens.first({ id });
  }

  findByHash(tokenHash: string): Promise<McpTokenRow | null> {
    return this.db.orm.public.McpTokens.first({ tokenHash });
  }

  async touch(id: number, at: Date): Promise<void> {
    await this.db.orm.public.McpTokens.where({ id }).update({ lastUsedAt: at });
  }
}
