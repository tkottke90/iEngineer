import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { alertsOffText } from './alerts.utils';

/** Says when a schedule sends no alerts, and to its owner when a post failed (N16). */
export function AlertsNotice({ setup }: { setup: ScheduleSetup }) {
  const alerts = setup.alerts.value;
  const off = alertsOffText(alerts);
  const failed = alerts?.postError;
  if (!off && !failed) return null;
  return (
    <p class="m-0 rounded-theme border border-border bg-surface p-3 text-sm">
      {off ? (
        <>
          <strong>This schedule sends no alerts.</strong> <span class="text-text-muted">{off}</span>
        </>
      ) : (
        <>
          <strong>The last alert could not be posted.</strong>{' '}
          <span class="text-text-muted">Discord said: {failed}</span>
        </>
      )}
    </p>
  );
}
