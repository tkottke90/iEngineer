/** Tokens a user makes for their LLM agent to reach the MCP server (Docs/Specs/mcp-server.md). */

export const AGENT_SCOPES = ['overlays:read', 'overlays:write', 'live:read'] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

export const AGENT_TOKEN_DAYS = [30, 90, 365] as const;
export type AgentTokenDays = (typeof AGENT_TOKEN_DAYS)[number];

export const AGENT_TOKEN_NAME_MAX = 64;

export const AGENT_TOKEN_LIMIT = 10;

/** A token stops while its user has not used the web app for this long. */
export const AGENT_IDLE_DAYS = 30;

/** A token as its owner sees it. The value is never part of it. */
export interface AgentToken {
  id: number;
  name: string;
  scopes: AgentScope[];
  /** ISO 8601. */
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

export interface AgentTokenList {
  tokens: AgentToken[];
}

export interface AgentTokenRequest {
  name: string;
  scopes: AgentScope[];
  days: AgentTokenDays;
}

/** The answer to making a token: the only time `value` is sent. */
export interface AgentTokenCreated {
  token: AgentToken;
  value: string;
}
