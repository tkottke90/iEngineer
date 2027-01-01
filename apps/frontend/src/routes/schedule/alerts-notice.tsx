import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { alertsOffText, buttonsText } from './alerts.utils';

/** Says when a schedule sends no alerts, and to its owner when a post failed (N16). */
export function AlertsNotice({ setup }: { setup: ScheduleSetup }) {
  const alerts = setup.alerts.value;
  const off = alertsOffText(alerts);
  const failed = alerts?.postError;
  const dead = buttonsText(alerts);
  if (!off && !failed && !dead) return null;
  return (
    <div class="flex flex-col gap-1 rounded-theme border border-border bg-surface p-3 text-sm">
      {dead && (
        <p class="m-0">
          <strong>Alert buttons will not work.</strong>{' '}
          <span class="text-text-muted">{dead} Drivers cannot acknowledge.</span>
        </p>
      )}
      {off ? (
        <p class="m-0">
          <strong>This schedule sends no alerts.</strong> <span class="text-text-muted">{off}</span>
        </p>
      ) : (
        failed && (
          <p class="m-0">
            <strong>The last alert could not be posted.</strong>{' '}
            <span class="text-text-muted">Discord said: {failed}</span>
          </p>
        )
      )}
    </div>
  );
}
