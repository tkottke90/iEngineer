import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { Drawer } from '@/components/drawer';
import { elapsed } from '@/components/shots/shots-panel';
import { createTriggersModel } from '@/models/triggers.model';
import { cn } from '@/utilities/cn';
import { ArmedSwitch, RuleSwitch } from './armed-switch';
import { firingText, MODE_LABELS, PROBLEM_LABELS } from './triggers.utils';

/** Overview's line on triggers, with a drawer to turn rules on and off (Docs/Specs/broadcast-triggers.md). */
export function TriggersStrip() {
  const model = useMemo(() => createTriggersModel(), []);
  useEffect(() => model.subscribe(), [model]);
  const open = useSignal(false);
  const now = useSignal(Date.now());
  useEffect(() => {
    const timer = setInterval(() => (now.value = Date.now()), 1000);
    return () => clearInterval(timer);
  }, [now]);

  const view = model.view.value;
  if (!view) return null;
  const { last, rules } = view;
  const problems = rules.some((r) => r.enabled && r.problem);

  return (
    <section aria-label="Triggers" class="ht-plate flex flex-wrap items-center gap-x-3 gap-y-2">
      <span class="text-sm">Triggers</span>
      <ArmedSwitch model={model} />
      <p class="order-last m-0 w-full text-sm text-text-muted sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">
        {last
          ? `Last: ${firingText(last)}, ${elapsed(now.value - last.at)} ago`
          : rules.length
            ? 'Nothing has fired yet'
            : 'No rules yet'}
      </p>
      <button type="button" class={cn(KEY, 'ml-auto')} onClick={() => (open.value = true)}>
        Rules ▸{problems && <span class="text-danger-500"> ⚠</span>}
      </button>
      {(model.failure.value ?? view.error) && (
        <p role="alert" class="m-0 w-full text-sm text-danger-500">
          {model.failure.value ?? view.error}
        </p>
      )}
      {open.value && (
        <Drawer title="Triggers" onClose={() => (open.value = false)}>
          <div class="flex flex-col gap-4">
            <div class="flex items-center gap-2 text-sm">
              All rules <ArmedSwitch model={model} />
            </div>
            <ul class="m-0 flex list-none flex-col gap-3 p-0">
              {rules.map((rule) => (
                <li key={rule.id} class="flex flex-wrap items-center gap-3 text-sm">
                  <RuleSwitch model={model} {...rule} />
                  <span class="min-w-0 flex-1">{rule.name}</span>
                  <span class="text-text-muted">{MODE_LABELS[rule.mode]}</span>
                  {rule.problem && (
                    <span class="w-full text-danger-500">⚠ {PROBLEM_LABELS[rule.problem]}</span>
                  )}
                </li>
              ))}
            </ul>
            <a href="/stream-control/broadcast" class="ht-navkey self-start">
              Edit rules in Broadcast →
            </a>
          </div>
        </Drawer>
      )}
    </section>
  );
}
