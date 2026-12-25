import { INPUT } from '@/components/camera/camera-controls';
import { useEffect, useMemo } from 'preact/hooks';
import { clientName, createObsModel, obsProblem, type ObsModel } from '@/models/obs.model';
import { cn } from '@/utilities/cn';
import { StreamControlLayout } from './stream-control';

/** What is on air and the scenes to switch to; pressing one switches at once. */
function Scenes({ model }: { model: ObsModel }) {
  const state = model.target.value!.state!;
  const pending = model.pending.value;
  return (
    <>
      <p class="m-0 text-lg">
        On air: <strong class="text-brand-500">{state.currentScene ?? '—'}</strong>
      </p>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label class="flex items-center gap-2">
          Transition
          <select
            class={cn(INPUT, 'w-auto')}
            value={model.transition.value ?? state.currentTransition ?? ''}
            onChange={(e) => (model.transition.value = e.currentTarget.value)}
          >
            {state.transitions.map((name) => (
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
            placeholder={String(state.transitionDurationMs ?? '—')}
            value={model.duration.value}
            onInput={(e) => (model.duration.value = e.currentTarget.value)}
          />
          ms
        </label>
      </div>
      <ul class="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:grid-cols-4">
        {state.scenes.map((scene) => (
          <li key={scene}>
            <button
              type="button"
              class="ht-navkey min-h-16 w-full cursor-pointer justify-center disabled:cursor-not-allowed disabled:opacity-50"
              aria-pressed={scene === state.currentScene}
              disabled={pending !== null}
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

function ObsPanel({ model }: { model: ObsModel }) {
  const view = model.view.value;
  if (!view) return <p class="m-0 text-text-muted">Loading…</p>;

  const target = model.target.value;
  const offered = model.offered.value;
  const problem = obsProblem(target);
  return (
    <>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        {offered.length > 1 ? (
          <label class="flex items-center gap-2 text-sm">
            Computer
            <select
              class={cn(INPUT, 'w-auto')}
              value={target?.clientId}
              onChange={(e) => model.pickClient(e.currentTarget.value)}
            >
              {offered.map((c) => (
                <option key={c.clientId} value={c.clientId}>
                  {clientName(c)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          target && <p class="m-0 text-sm">{clientName(target)}</p>
        )}
        <p class={cn('m-0 text-sm', problem ? 'text-text-muted' : 'text-brand-500')}>
          {problem ? '○ Not connected' : '● Connected'}
        </p>
      </div>
      {problem ? <p class="m-0">{problem}</p> : <Scenes model={model} />}
      {model.failure.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {model.failure.value}
        </p>
      )}
    </>
  );
}

/** `/stream-control/obs`: the user's own OBS (Docs/Specs/obs-connection.md §4). */
export function StreamObs() {
  const model = useMemo(() => createObsModel(), []);
  useEffect(() => model.subscribe(), [model]);

  return (
    <StreamControlLayout page="obs">
      <section aria-label="OBS" class="ht-plate flex flex-col gap-4">
        <ObsPanel model={model} />
      </section>
    </StreamControlLayout>
  );
}
