import { createHash, randomBytes } from 'node:crypto';
import {
  AGENT_IDLE_DAYS,
  AGENT_SCOPES,
  AGENT_TOKEN_LIMIT,
  type AgentScope,
  type AgentToken,
  type AgentTokenCreated,
  type AgentTokenRequest,
  type AgentWebhook,
} from '@iracing-engineer/types';
import type { McpTokenRow, McpTokensDao } from '../../dao/mcp-tokens.dao.js';
import type { UserDao } from '../../dao/users.dao.js';

export const TOKEN_PREFIX = 'ie_mcp_';
const TOKEN_RE = /^ie_mcp_[A-Za-z0-9_-]{43}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export const hashToken = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

/** What a presented token may do, and for whom. */
export interface AgentCaller {
  tokenId: number;
  userId: number;
  scopes: AgentScope[];
}

export function toAgentToken(row: McpTokenRow, webhook: AgentWebhook | null = null): AgentToken {
  return {
    id: row.id,
    name: row.name,
    scopes: AGENT_SCOPES.filter((scope) => row.scopes.includes(scope)),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    webhook,
  };
}

/** A user's agent tokens (Docs/Specs/mcp-server.md, Tokens). */
export class AgentTokens {
  constructor(
    private readonly tokens: McpTokensDao,
    private readonly users: Pick<UserDao, 'findById'>,
    private readonly clock: () => number = Date.now,
  ) {}

  async list(userId: number): Promise<AgentToken[]> {
    return (await this.tokens.listByUser(userId)).map((row) => toAgentToken(row));
  }

  /** `limit` when the user already holds the most they may; expired tokens count until revoked. */
  async create(userId: number, request: AgentTokenRequest): Promise<AgentTokenCreated | 'limit'> {
    const value = TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const row = await this.tokens.createWithin(AGENT_TOKEN_LIMIT, {
      userId,
      name: request.name,
      scopes: [...new Set(request.scopes)],
      tokenHash: hashToken(value),
      expiresAt: new Date(this.clock() + request.days * DAY_MS),
    });
    return row ? { token: toAgentToken(row), value } : 'limit';
  }

  revoke(userId: number, id: number): Promise<boolean> {
    return this.tokens.delete(userId, id);
  }

  private async working(row: McpTokenRow | null): Promise<McpTokenRow | null> {
    const now = this.clock();
    if (!row || row.expiresAt.getTime() <= now) return null;
    const user = await this.users.findById(row.userId);
    if (!user?.lastWebUse || now - user.lastWebUse.getTime() > AGENT_IDLE_DAYS * DAY_MS)
      return null;
    return row;
  }

  /** The user of a token that `verify` would accept, by id; null otherwise. Does not count as use. */
  async userOfWorking(tokenId: number): Promise<number | null> {
    return (await this.working(await this.tokens.findById(tokenId)))?.userId ?? null;
  }

  /** Null for a token that is unknown, revoked or expired, or whose user has not used the web app lately. */
  async verify(value: string): Promise<AgentCaller | null> {
    if (!TOKEN_RE.test(value)) return null;
    const row = await this.working(await this.tokens.findByHash(hashToken(value)));
    if (!row) return null;

    await this.tokens.touch(row.id, new Date(this.clock()));
    return { tokenId: row.id, userId: row.userId, scopes: toAgentToken(row).scopes };
  }
}
