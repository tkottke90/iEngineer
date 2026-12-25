import { useEffect, useMemo } from 'preact/hooks';
import { INPUT } from '@/components/camera/camera-controls';
import { clientName, createObsModel, obsProblem, type ObsModel } from '@/models/obs.model';
import { cn } from '@/utilities/cn';

/** What is on air and the scenes to switch to; pressing one switches at once. */
function Scenes({ model }: { model: ObsModel }) {
  const { state, setup } = model.target.value!;
  const usable = state?.status === 'connected';
  // Away from OBS the remembered lists stand in, and nothing is claimed to be on air.
  const scenes = usable ? state.scenes : setup!.scenes;
  const transitions = usable ? state.transitions : setup!.transitions;
  const onAir = usable ? state.currentScene : null;
  const pending = model.pending.value;
  return (
    <>
      <p class="m-0">
        On air: <strong class="text-brand-500">{onAir ?? '—'}</strong>
      </p>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label class="flex items-center gap-2">
          Transition
          <select
            class={cn(INPUT, 'w-auto')}
            disabled={!usable}
            value={model.transition.value ?? (usable ? state.currentTransition : null) ?? ''}
            onChange={(e) => (model.transition.value = e.currentTarget.value)}
          >
            {transitions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label class="flex items-center gap-2">
          Duration
          <input
            class={cn(INPUT, 'w-24')}
            type="number"
            min="50"
            max="20000"
            step="50"
            disabled={!usable}
            placeholder={String((usable ? state.transitionDurationMs : null) ?? '—')}
            value={model.duration.value}
            onInput={(e) => (model.duration.value = e.currentTarget.value)}
          />
          ms
        </label>
      </div>
      <ul aria-label="Scenes" class="m-0 grid list-none grid-cols-2 gap-3 p-0">
        {scenes.map((scene) => (
          <li key={scene}>
            <button
              type="button"
              class="ht-navkey min-h-12 w-full cursor-pointer justify-center disabled:cursor-not-allowed disabled:opacity-50"
              aria-pressed={scene === onAir}
              disabled={!usable || pending !== null}
              onClick={() => void model.switchTo(scene)}
            >
              {scene}
              {pending === scene && '…'}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The user's own OBS (Docs/Specs/obs-connection.md §4). Nothing until a client of theirs has OBS control on. */
export function ObsPanel() {
  const model = useMemo(() => createObsModel(), []);
  useEffect(() => model.subscribe(), [model]);

  const target = model.target.value;
  if (!target) return null;
  const configured = model.configured.value;
  const problem = obsProblem(target);
  return (
    <section
      aria-label="OBS"
      class="ht-plate flex flex-col gap-3 lg:max-h-[50%] lg:shrink-0 lg:overflow-y-auto"
    >
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {configured.length > 1 ? (
          <label class="flex items-center gap-2">
            OBS on
            <select
              class={cn(INPUT, 'w-auto')}
              value={target.clientId}
              onChange={(e) => model.pickClient(e.currentTarget.value)}
            >
              {configured.map((c) => (
                <option key={c.clientId} value={c.clientId}>
                  {clientName(c)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p class="m-0">OBS · {clientName(target)}</p>
        )}
        <p class={cn('m-0', problem ? 'text-text-muted' : 'text-brand-500')}>
          {problem ? '○ Not connected' : '● Connected'}
        </p>
      </div>
      {problem && <p class="m-0 text-sm">{problem}</p>}
      <Scenes model={model} />
      {model.failure.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {model.failure.value}
        </p>
      )}
    </section>
  );
}
