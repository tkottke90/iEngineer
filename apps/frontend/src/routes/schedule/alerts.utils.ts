import type { ScheduleAlertsOff, ScheduleAlertsStatus } from '@iracing-engineer/types';
import { clock } from './schedule.utils';

// What a schedule's pages say about its Discord alerts (Docs/Specs/discord-schedule-alerts.md §2).

const REASONS: Record<Exclude<ScheduleAlertsOff, 'completed'>, string> = {
  off: 'Discord is not set up on this server.',
  no_channel: 'The owner has not chosen a Discord channel.',
  no_bot: 'The owner has not connected a Discord bot.',
  token_rejected: 'Discord refused the owner’s bot token.',
  not_final: 'They start once the schedule is Final.',
  no_start: 'The schedule has no start time.',
};

/** Why no alerts are sent, or null while they are (or the race is over). */
export function alertsOffText(alerts: ScheduleAlertsStatus | null): string | null {
  return !alerts?.off || alerts.off === 'completed' ? null : REASONS[alerts.off];
}

const BUTTONS: Record<Exclude<ScheduleAlertsStatus['buttons'], 'ok'>, string> = {
  no_public_url: 'This server has no public address, so Discord cannot reach it.',
  unverified: 'Discord has not reached the bot’s interactions endpoint yet.',
};

/** Why the buttons on alerts will fail, or null while they work or nothing is posted. */
export function buttonsText(alerts: ScheduleAlertsStatus | null): string | null {
  if (!alerts?.channel || alerts.off === 'completed' || alerts.buttons === 'ok') return null;
  return BUTTONS[alerts.buttons] ?? null;
}

/** What to show beside the slot that starts a turn once its driver was alerted. */
export function alertText(alerts: ScheduleAlertsStatus | null, slotNo: number): string | null {
  const sent = alerts?.alerts.filter((a) => a.slots[0] === slotNo) ?? [];
  if (sent.length === 0) return null;
  const at = sent.find((a) => a.acknowledgedAt)?.acknowledgedAt;
  return at ? `Acknowledged ${clock(at)}` : 'Alerted, not yet acknowledged';
}
