// Broadcast triggers: rules that run a saved shot on a game event (Docs/Specs/contracts/triggers.md).
import type { ShotContent } from './shots.js';

export const TRIGGER_NAME_MAX = 40;
export const TRIGGER_RULES_MAX = 30;
export const SCENE_DELAY_MAX_MS = 2000;
export const REPAIRS_DEFAULT_SECONDS = 30;

export const CONDITION_TYPES = [
  'pit_enter',
  'stall_enter',
  'stall_leave',
  'pit_leave',
  'tow',
  'repairs',
  'caution',
  'green',
  'white',
  'checkered',
  'rain_start',
  'rain_stop',
  'wet',
  'dry',
] as const;

export type ConditionType = (typeof CONDITION_TYPES)[number];
export type Condition =
  | { type: Exclude<ConditionType, 'repairs'> }
  | { type: 'repairs'; seconds: number };

export type TriggerMode = 'switch' | 'line_up';

export interface TriggerRuleInput {
  name: string;
  condition: Condition;
  /** The saved shot it runs; kept when that shot is deleted. */
  shotId: number;
  mode: TriggerMode;
  enabled: boolean;
}

/** `shot_deleted`: it cannot run. `no_data`: nothing is reporting what it watches. */
export type TriggerProblem = 'shot_deleted' | 'no_data';

export interface TriggerRule extends TriggerRuleInput {
  id: number;
  problem: TriggerProblem | null;
}

/** The last rule that fired. */
export interface TriggerFiring {
  ruleName: string;
  shotName: string;
  at: number;
  outcome: 'switched' | 'lined_up' | 'failed';
  /** Why it failed, or what was left out. */
  detail: string | null;
}

export interface TriggersView {
  /** The master switch. */
  armed: boolean;
  /** In priority order. */
  rules: TriggerRule[];
  last: TriggerFiring | null;
  sceneDelayMs: number;
  /** Set while the rules could not be read. */
  error: string | null;
}

/** A shot a rule put in Next, for the user to take. */
export interface LinedUp {
  ruleName: string;
  content: ShotContent;
  at: number;
}

function parseCondition(v: unknown): Condition | null {
  const c = v as { type?: unknown; seconds?: unknown } | null;
  if (!c || typeof c !== 'object' || !CONDITION_TYPES.includes(c.type as ConditionType))
    return null;
  if (c.type !== 'repairs') return { type: c.type as Exclude<ConditionType, 'repairs'> };
  const seconds = c.seconds ?? REPAIRS_DEFAULT_SECONDS;
  return Number.isInteger(seconds) && (seconds as number) >= 0 && (seconds as number) <= 3600
    ? { type: 'repairs', seconds: seconds as number }
    : null;
}

/** A rule from the browser or the database with only the contract's fields, or why it is refused. */
export function parseTriggerRule(v: unknown): TriggerRuleInput | string {
  const r = (v ?? {}) as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (!name || name.length > TRIGGER_NAME_MAX) {
    return `Name the rule in 1 to ${TRIGGER_NAME_MAX} characters`;
  }
  const condition = parseCondition(r.condition);
  if (!condition) return 'Choose what the rule watches';
  if (!Number.isInteger(r.shotId)) return 'Choose a saved shot';
  if (r.mode !== 'switch' && r.mode !== 'line_up') return 'Choose whether it switches or lines up';
  return {
    name,
    condition,
    shotId: r.shotId as number,
    mode: r.mode,
    enabled: r.enabled !== false,
  };
}
