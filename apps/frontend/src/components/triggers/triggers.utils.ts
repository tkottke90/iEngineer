import type {
  Condition,
  ConditionType,
  TriggerFiring,
  TriggerMode,
  TriggerProblem,
} from '@iracing-engineer/types';

export const CONDITION_LABELS: Record<ConditionType, string> = {
  pit_enter: 'Pit road: enters',
  stall_enter: 'Pit stall: enters',
  stall_leave: 'Pit stall: leaves',
  pit_leave: 'Pit road: leaves',
  tow: 'Tow starts',
  repairs: 'Repairs start',
  caution: 'Caution',
  green: 'Green after a caution',
  white: 'White flag',
  checkered: 'Chequered flag',
  rain_start: 'Rain: starts',
  rain_stop: 'Rain: stops',
  wet: 'Track declared wet',
  dry: 'Track declared dry',
};

export const MODE_LABELS: Record<TriggerMode, string> = { switch: 'Switch', line_up: 'Line up' };

export const PROBLEM_LABELS: Record<TriggerProblem, string> = {
  shot_deleted: 'Its shot was deleted',
  no_data: 'No data for this',
};

export const conditionLabel = (c: Condition): string =>
  c.type === 'repairs'
    ? `${CONDITION_LABELS.repairs} (over ${c.seconds} s)`
    : CONDITION_LABELS[c.type];

/** What the last rule did, without how long ago. */
export function firingText({ ruleName, shotName, outcome, detail }: TriggerFiring): string {
  const did = outcome === 'lined_up' ? ' (lined up)' : outcome === 'failed' ? ' (failed)' : '';
  return `${ruleName} → ${shotName}${did}${detail ? `: ${detail}` : ''}`;
}
