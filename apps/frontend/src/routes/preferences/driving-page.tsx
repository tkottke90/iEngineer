import type { DrivingPreferences } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { attempt } from '@/models/overlay-list.model';
import { accountActions, useCurrentUser } from '@/services/user.service';
import { DrivingFields } from '@/routes/schedule/my-preferences';
import { PreferencesLayout, PreferencesPanel } from './preferences-layout';

/**
 * `/preferences/driving` (Docs/Specs/schedule-signup.md §4): the saved driving preferences (PF6), copied into a
 * schedule when you join it. Later changes here do not reach schedules already joined (PF7).
 */
export function DrivingPage() {
  const user = useCurrentUser().value;
  const error = useSignal<string | null>(null);
  // A refused save puts the fields back to the saved set.
  const refused = useSignal(0);
  if (!user) {
    return (
      <PreferencesLayout page="driving">
        <p class="text-sm text-text-muted">Loading…</p>
      </PreferencesLayout>
    );
  }
  const saved = user.preferences.driving;
  const save = async (driving: DrivingPreferences) => {
    const outcome = await attempt(() => accountActions.setPreferences({ driving }), 'account');
    error.value = outcome.ok ? null : outcome.message;
    if (!outcome.ok) refused.value++;
  };
  return (
    <PreferencesLayout page="driving">
      <PreferencesPanel title="Driving preferences">
        <p class="m-0 text-sm text-text-muted">
          Joining a schedule copies these into it, where you can change them for that race alone.
          Changes here do not reach schedules you have already joined.
        </p>
        <DrivingFields
          key={`${JSON.stringify(saved)}:${refused.value}`}
          value={saved}
          disabled={false}
          onSave={(driving) => void save(driving)}
        />
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error.value}
          </p>
        )}
      </PreferencesPanel>
    </PreferencesLayout>
  );
}
