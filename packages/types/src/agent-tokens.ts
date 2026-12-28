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
  webhook: AgentWebhook | null;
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

/** A file an agent changed that the owner can still put back. */
export interface AgentChange {
  path: string;
  /** The agent created the file: restoring removes it. */
  created: boolean;
  /** When the agent first changed it, ISO 8601. */
  at: string;
}

/** The answer of a restore: what was put back, the item's files and what can still be restored. */
export interface Restored<File> {
  restored: string[];
  files: File[];
  changes: AgentChange[];
}

/** The race events an agent can wait for or be sent (Docs/Specs/mcp-server.md, Events): only ones the server publishes. */
export const AGENT_EVENT_TYPES = [
  'session:phase_change',
  'session:flag_yellow',
  'session:flag_green',
  'session:flag_checkered',
  'session:safety_car_deployed',
  'session:safety_car_cleared',
  'hero:lap_complete',
  'hero:pit_entry',
  'hero:pit_exit',
  'hero:position_change',
  'hero:incident',
  'hero:status_change',
  'hero:blue_flag',
  'hero:blue_flag_cleared',
  'hero:fuel_critical',
  'hero:pit_window_open',
  'hero:pace_degradation',
  'hero:tow',
  'hero:repair_cleared',
  'competitor:pit_entry',
  'competitor:pit_exit',
  'competitor:position_change',
  'competitor:status_change',
  'gap:closing',
  'gap:battle',
  'gap:resolved',
  'gap:pulling_away',
] as const;
export type AgentEventType = (typeof AGENT_EVENT_TYPES)[number];

/** What an agent gets about an event: no internal payload. */
export interface AgentEvent {
  type: AgentEventType | 'session:started' | 'session:ended';
  lap: number | null;
  sessionTime: number | null;
  carNumber: string | null;
  driver: string | null;
  message: string;
}

/** A token's event webhook, as its owner sees it. The signing secret is never read back. */
export interface AgentWebhook {
  url: string;
  types: AgentEventType[];
  lastDeliveryAt: string | null;
  /** `ok`, or why the last delivery failed; null before the first. */
  lastStatus: string | null;
}
