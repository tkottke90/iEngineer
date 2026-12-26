import {
  CONDITION_TYPES,
  REPAIRS_DEFAULT_SECONDS,
  SCENE_DELAY_MAX_MS,
  TRIGGER_NAME_MAX,
  type ConditionType,
  type SavedShot,
  type TriggerMode,
  type TriggerRule,
  type TriggerRuleInput,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { DANGER_KEY, Field, Modal } from '@/components/dialog';
import { ArmedSwitch, RuleSwitch } from '@/components/triggers/armed-switch';
import {
  CONDITION_LABELS,
  conditionLabel,
  MODE_LABELS,
  PROBLEM_LABELS,
} from '@/components/triggers/triggers.utils';
import { createShotsModel } from '@/models/shots.model';
import { createTriggersModel, type TriggersModel } from '@/models/triggers.model';
import { cn } from '@/utilities/cn';
import { StreamControlLayout } from './stream-control';

function RuleEditor({
  model,
  shots,
  rule,
  onClose,
}: {
  model: TriggersModel;
  shots: SavedShot[];
  rule: TriggerRule | null;
  onClose: () => void;
}) {
  const name = useSignal(rule?.name ?? '');
  const type = useSignal<ConditionType>(rule?.condition.type ?? 'pit_enter');
  const seconds = useSignal(
    String(rule?.condition.type === 'repairs' ? rule.condition.seconds : REPAIRS_DEFAULT_SECONDS),
  );
  const shotId = useSignal(rule?.shotId ?? shots[0]?.id ?? 0);
  const mode = useSignal<TriggerMode>(rule?.mode ?? 'switch');

  const save = async (e: Event) => {
    e.preventDefault();
    const input: TriggerRuleInput = {
      name: name.value,
      condition:
        type.value === 'repairs'
          ? { type: 'repairs', seconds: Number(seconds.value) }
          : { type: type.value },
      shotId: shotId.value,
      mode: mode.value,
      enabled: rule?.enabled ?? true,
    };
    if (await model.save(rule?.id ?? null, input)) onClose();
  };

  return (
    <Modal title={rule ? 'Edit rule' : 'Add rule'} onClose={onClose}>
      <form class="flex flex-col gap-3" onSubmit={(e) => void save(e)}>
        <Field label="Name">
          <input
            class={INPUT}
            required
            maxLength={TRIGGER_NAME_MAX}
            value={name}
            onInput={(e) => (name.value = e.currentTarget.value)}
          />
        </Field>
        <Field label="When">
          <select
            class={INPUT}
            value={type}
            onChange={(e) => (type.value = e.currentTarget.value as ConditionType)}
          >
            {CONDITION_TYPES.map((t) => (
              <option key={t} value={t}>
                {CONDITION_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        {type.value === 'repairs' && (
          <Field label="Required repair over (seconds)">
            <input
              class={INPUT}
              type="number"
              min="0"
              max="3600"
              value={seconds}
              onInput={(e) => (seconds.value = e.currentTarget.value)}
            />
          </Field>
        )}
        <Field label="Shot">
          <select
            class={INPUT}
            value={shotId}
            onChange={(e) => (shotId.value = Number(e.currentTarget.value))}
          >
            {!shots.some((s) => s.id === shotId.value) && (
              <option value={shotId.value}>Choose…</option>
            )}
            {shots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Then">
          <select
            class={INPUT}
            value={mode}
            onChange={(e) => (mode.value = e.currentTarget.value as TriggerMode)}
          >
            <option value="switch">Switch to it</option>
            <option value="line_up">Line it up for me to take</option>
          </select>
        </Field>
        {model.failure.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {model.failure}
          </p>
        )}
        <div class="flex justify-end gap-2">
          <button type="button" class={KEY} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" class={KEY} disabled={model.busy.value}>
            Save rule
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Stream Control's broadcast settings (Docs/Specs/broadcast-triggers.md): trigger rules for now. */
export function StreamBroadcast() {
  const model = useMemo(() => createTriggersModel(), []);
  useEffect(() => model.subscribe(), [model]);
  const shotsModel = useMemo(() => createShotsModel(), []);
  useEffect(() => shotsModel.subscribe(), [shotsModel]);
  /** The rule being edited, 'new', or neither. */
  const editing = useSignal<TriggerRule | 'new' | null>(null);
  const deleting = useSignal<TriggerRule | null>(null);

  const view = model.view.value;
  const shots = shotsModel.view.value?.saved ?? [];

  return (
    <StreamControlLayout page="broadcast">
      {view && (
        <section aria-label="Triggers" class="ht-plate flex flex-col gap-4">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 class="ht-plate-title m-0 flex-1">Triggers</h2>
            <ArmedSwitch model={model} />
          </div>
          <label class="flex flex-wrap items-center gap-2 text-sm">
            Change the scene
            <input
              class={cn(INPUT, 'w-24')}
              type="number"
              min="0"
              max={SCENE_DELAY_MAX_MS}
              step="50"
              value={view.sceneDelayMs}
              onChange={(e) => void model.setDelay(Number(e.currentTarget.value))}
            />
            ms after the camera
          </label>
          {view.error && <p class="m-0 text-sm text-danger-500">{view.error}</p>}
          {!editing.value && model.failure.value && (
            <p role="alert" class="m-0 text-sm text-danger-500">
              {model.failure}
            </p>
          )}
          <ol aria-label="Rules, highest priority first" class="m-0 flex list-none flex-col p-0">
            {view.rules.map((rule, i) => (
              <li
                key={rule.id}
                class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-3 text-sm"
              >
                <RuleSwitch model={model} {...rule} />
                <strong class="min-w-0 flex-1 sm:flex-none sm:basis-40">{rule.name}</strong>
                <span class="w-full text-text-muted sm:w-auto sm:flex-1">
                  {conditionLabel(rule.condition)} →{' '}
                  {shots.find((s) => s.id === rule.shotId)?.name ?? 'no shot'} ·{' '}
                  {MODE_LABELS[rule.mode]}
                  {rule.problem && (
                    <span class="text-danger-500"> ⚠ {PROBLEM_LABELS[rule.problem]}</span>
                  )}
                </span>
                <span class="ml-auto flex gap-2">
                  <button
                    type="button"
                    class={KEY}
                    aria-label={`Move ${rule.name} up`}
                    disabled={i === 0 || model.busy.value}
                    onClick={() => void model.move(rule.id, true)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class={KEY}
                    aria-label={`Move ${rule.name} down`}
                    disabled={i === view.rules.length - 1 || model.busy.value}
                    onClick={() => void model.move(rule.id, false)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    class={KEY}
                    aria-label={`Edit ${rule.name}`}
                    onClick={() => (editing.value = rule)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    class={DANGER_KEY}
                    aria-label={`Delete ${rule.name}`}
                    onClick={() => (deleting.value = rule)}
                  >
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ol>
          {shots.length === 0 && (
            <p class="m-0 text-sm text-text-muted">
              A rule runs a saved shot. Save one on the Overview first.
            </p>
          )}
          <button
            type="button"
            class={cn(KEY, 'self-start')}
            disabled={shots.length === 0}
            onClick={() => (editing.value = 'new')}
          >
            + Add rule
          </button>
        </section>
      )}
      {editing.value && (
        <RuleEditor
          model={model}
          shots={shots}
          rule={editing.value === 'new' ? null : editing.value}
          onClose={() => {
            editing.value = null;
            model.failure.value = null;
          }}
        />
      )}
      {deleting.value && (
        <Modal title={`Delete ${deleting.value.name}?`} onClose={() => (deleting.value = null)}>
          <div class="flex justify-end gap-2">
            <button type="button" class={KEY} autofocus onClick={() => (deleting.value = null)}>
              Cancel
            </button>
            <button
              type="button"
              class={DANGER_KEY}
              onClick={async () => {
                await model.remove(deleting.value!.id);
                deleting.value = null;
              }}
            >
              Delete rule
            </button>
          </div>
        </Modal>
      )}
    </StreamControlLayout>
  );
}
