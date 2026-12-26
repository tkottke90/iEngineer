import { KEY } from '@/components/camera/camera-controls';
import type { TriggersModel } from '@/models/triggers.model';
import { cn } from '@/utilities/cn';

/** The master switch over every rule. */
export function ArmedSwitch({ model }: { model: TriggersModel }) {
  const armed = model.view.value?.armed ?? false;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={armed}
      aria-label="Triggers"
      aria-pressed={armed}
      class={cn(KEY, 'min-w-14')}
      disabled={model.busy.value}
      onClick={() => void model.arm(!armed)}
    >
      {armed ? 'On' : 'Off'}
    </button>
  );
}

export function RuleSwitch({
  model,
  id,
  name,
  enabled,
}: {
  model: TriggersModel;
  id: number;
  name: string;
  enabled: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-pressed={enabled}
      aria-label={`${name} enabled`}
      class={cn(KEY, 'min-w-14')}
      disabled={model.busy.value}
      onClick={() => void model.enable(id, !enabled)}
    >
      {enabled ? 'On' : 'Off'}
    </button>
  );
}
