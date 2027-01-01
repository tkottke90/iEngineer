import type { ScheduleAlertsStatus } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { alertsOffText, alertText, buttonsText } from './alerts.utils';

const status = (over: Partial<ScheduleAlertsStatus> = {}): ScheduleAlertsStatus => ({
  channel: null,
  off: null,
  postError: null,
  unlinked: [],
  alerts: [],
  buttons: 'ok',
  ...over,
});

describe('alert texts', () => {
  it('says why no alerts are sent, and nothing once the race is over', () => {
    expect(alertsOffText(status({ off: 'no_channel' }))).toContain('channel');
    expect(alertsOffText(status({ off: 'completed' }))).toBeNull();
    expect(alertsOffText(status())).toBeNull();
    expect(alertsOffText(null)).toBeNull();
  });

  it('warns when buttons cannot work, only once there is a channel', () => {
    const channel = { guildId: '1', channelId: '2' };

    expect(buttonsText(status({ buttons: 'unverified', channel }))).toContain('endpoint');
    expect(buttonsText(status({ buttons: 'no_public_url', channel }))).toContain('public');
    expect(buttonsText(status({ buttons: 'unverified' }))).toBeNull();
    expect(buttonsText(status({ channel }))).toBeNull();
  });

  it('shows the acknowledgement beside the slot that starts the turn', () => {
    const alerts = status({
      alerts: [
        { userId: 2, slots: [3, 4], acknowledgedAt: '2027-01-02T10:00:00Z' },
        { userId: 1, slots: [5], acknowledgedAt: null },
      ],
    });

    expect(alertText(alerts, 3)).toContain('Acknowledged');
    expect(alertText(alerts, 4)).toBeNull();
    expect(alertText(alerts, 5)).toContain('not yet');
  });
});
