import { useSignal, type Signal } from '@preact/signals';
import { X, Zap } from 'lucide-preact';
import type { Ref } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { elapsed } from '@/components/shots/shots-panel';
import type { TriggersModel } from '@/models/triggers.model';
import { ArmedSwitch, RuleSwitch } from './armed-switch';
import { firingText, MODE_LABELS, PROBLEM_LABELS } from './triggers.utils';

/** Opens the Triggers drawer; it says whether triggers are on, so that shows while the drawer is closed. */
export function TriggersButton({
  model,
  open,
  buttonRef,
}: {
  model: TriggersModel;
  open: Signal<boolean>;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const view = model.view.value;
  if (!view) return null;
  return (
    <button
      ref={buttonRef}
      type="button"
      class="ht-navkey flex cursor-pointer items-center gap-2"
      aria-expanded={open.value}
      aria-controls="triggers-drawer"
      onClick={() => (open.value = !open.value)}
    >
      <Zap size={16} aria-hidden="true" />
      Triggers · {view.armed ? 'On' : 'Off'}
      {view.rules.some((r) => r.enabled && r.problem) && <span class="text-danger-500">⚠</span>}
    </button>
  );
}

/** The master switch, the last rule that fired and each rule's switch, beside the Overview. */
export function TriggersDrawer({ model, onClose }: { model: TriggersModel; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const now = useSignal(Date.now());
  useEffect(() => {
    const timer = setInterval(() => (now.value = Date.now()), 1000);
    return () => clearInterval(timer);
  }, [now]);
  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const view = model.view.value;
  if (!view) return null;
  const { last, rules } = view;

  return (
    // Non-modal, like the Camera drawer, so the shots beside it stay usable; the resets undo dialog defaults.
    <dialog
      open
      id="triggers-drawer"
      aria-label="Triggers"
      class="ht-plate fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-auto max-h-none w-[90%] max-w-none flex-col gap-4 overflow-y-auto border-0 bg-transparent text-text md:w-[50%]"
    >
      <div class="flex items-start justify-between gap-3">
        <h2 class="ht-plate-title">Triggers</h2>
        <button
          ref={closeButton}
          type="button"
          aria-label="Close triggers"
          class="cursor-pointer rounded-theme-sm p-1 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-brand-500"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div class="flex items-center gap-2 text-sm">
        All rules <ArmedSwitch model={model} />
      </div>
      <p class="m-0 text-sm text-text-muted">
        {last
          ? `Last: ${firingText(last)}, ${elapsed(now.value - last.at)} ago`
          : rules.length
            ? 'Nothing has fired yet'
            : 'No rules yet'}
      </p>
      {(model.failure.value ?? view.error) && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {model.failure.value ?? view.error}
        </p>
      )}
      <ul class="m-0 flex list-none flex-col gap-3 p-0">
        {rules.map((rule) => (
          <li key={rule.id} class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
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
    </dialog>
  );
}
