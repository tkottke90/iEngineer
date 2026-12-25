// OBS Pub/Sub constants. Values must match apps/tauri-client/src-tauri/src/contracts/obs.rs — a Rust test reads this
// file and fails if they drift.
import type { ObsState } from './generated/ObsState.js';

export const OBS_COMMAND_PREFIX = 'obs:command';
export const OBS_ACK_PREFIX = 'obs:ack';
export const OBS_STATE_PREFIX = 'obs:state';
export const OBS_STATE_TTL_SECS = 6;
export const OBS_PROTOCOL_VERSION = 1;
export const OBS_MIN_DURATION_MS = 50;
export const OBS_MAX_DURATION_MS = 20_000;

export type { ObsAck } from './generated/ObsAck.js';
export type { ObsAckStatus } from './generated/ObsAckStatus.js';
export type { ObsCommand } from './generated/ObsCommand.js';
export type { ObsState } from './generated/ObsState.js';
export type { ObsStatus } from './generated/ObsStatus.js';

/** How a switch request ended (Docs/Specs/contracts/obs.md, Server outcomes). */
export type ObsOutcome =
  | 'applied'
  | 'rejected'
  | 'invalid'
  | 'not_connected'
  | 'disabled'
  | 'obs_unavailable'
  | 'not_delivered'
  | 'timeout';

export interface ObsSwitchRequest {
  clientId: string;
  scene: string;
  transition?: string;
  durationMs?: number;
}

export interface ObsActionResult {
  /** Null when nothing was published. */
  id: string | null;
  clientId: string;
  scene: string;
  outcome: ObsOutcome;
  reason: string | null;
  at: number;
}

/** What the server remembers of a client with OBS control on, so it is still known while the client is away. */
export interface ObsSetup {
  computerName: string;
  /** From the last time the client reached OBS; empty if it never has. */
  scenes: string[];
  transitions: string[];
}

/** One of the user's registered clients, as the browser sees it. */
export interface ObsClientView {
  clientId: string;
  /** The client is connected (it has camera presence or OBS state). */
  online: boolean;
  /** Null when it is offline, or online on a version without OBS control. */
  state: ObsState | null;
  /** Null when OBS control is not turned on for this client. */
  setup: ObsSetup | null;
}

export interface ObsView {
  clients: ObsClientView[];
  lastResult: ObsActionResult | null;
}
