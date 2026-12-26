import type { CameraPanelState, ObsClientView } from '@iracing-engineer/types';
import { useComputed, useSignal, type ReadonlySignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { FOLLOW_BUTTONS, INPUT, KEY } from '@/components/camera/camera-controls';
import { clientName as cameraName, nowShowing } from '@/components/camera/camera.utils';
import { clientName as obsName, obsProblem, type ObsModel } from '@/models/obs.model';
import { contentOf, createShotsModel, missingFrom, type Draft } from '@/models/shots.model';
import { cn } from '@/utilities/cn';

const ROLES = [
  ['us', 'Us'],
  ['ahead', 'Ahead'],
  ['behind', 'Behind'],
  ['leader', 'Leader'],
  ...FOLLOW_BUTTONS,
] as const;

/** "4:12", for how long what is on air has been there. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function Choice({
  label,
  value,
  options,
  none,
  disabled,
  onPick,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  /** The empty choice's label, when there is one. */
  none?: string;
  disabled?: boolean;
  onPick: (value: string) => void;
}) {
  // A saved value the session or OBS no longer has stays visible rather than reading as another.
  const known = value === '' || options.some(([v]) => v === value);
  return (
    <label class="flex items-center gap-2 text-sm">
      {label}
      <select
        class={cn(INPUT, 'w-auto')}
        disabled={disabled}
        value={value}
        onChange={(e) => onPick(e.currentTarget.value)}
      >
        {none !== undefined && <option value="">{none}</option>}
        {!known && <option value={value}>{value} (not here)</option>}
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Shots: a scene and a camera taken together (Docs/Specs/obs-shots.md). Shown once OBS control is set up, like the OBS
 * controls, whose view it shares.
 */
export function ShotsPanel({
  obs,
  camera,
}: {
  obs: ObsModel;
  camera: ReadonlySignal<CameraPanelState | null>;
}) {
  const model = useMemo(() => createShotsModel(), []);
  useEffect(() => model.subscribe(), [model]);

  const now = useSignal(Date.now());
  useEffect(() => {
    const timer = setInterval(() => (now.value = Date.now()), 1000);
    return () => clearInterval(timer);
  }, [now]);

  const naming = useSignal<string | null>(null);
  const obsTarget = useComputed((): ObsClientView | null => {
    const clients = obs.configured.value;
    const chosen = model.view.value?.computers.obs;
    if (chosen) return clients.find((c) => c.clientId === chosen) ?? null;
    return clients.length === 1 ? clients[0]! : null;
  });

  const view = model.view.value;
  if (!obs.configured.value.length || !view) return null;

  const draft = model.next.value;
  const state = obsTarget.value?.state;
  const connected = state?.status === 'connected';
  const problem = obsTarget.value && obsProblem(obsTarget.value);
  const scenes = (connected ? state.scenes : obsTarget.value?.setup?.scenes) ?? [];
  const transitions = (connected ? state.transitions : obsTarget.value?.setup?.transitions) ?? [];
  const panel = camera.value;
  const groups = [...new Set((panel?.groups ?? []).map((g) => g.group_name))];
  const cars = panel?.cars ?? [];
  const cameraClients = panel?.clients ?? [];
  const cameraId =
    view.computers.camera ?? (cameraClients.length === 1 ? cameraClients[0]!.clientId : null);
  const current = cameraClients.find((c) => c.clientId === cameraId)?.current ?? null;
  const content = contentOf(draft);
  const busy = model.busy.value;
  const pairs = (names: string[]) => names.map((n) => [n, n] as const);
  const edit = (change: Partial<Draft>) => model.edit(change);

  const saveAs = async () => {
    const name = naming.value?.trim();
    if (name && (await model.save(name))) naming.value = null;
  };

  return (
    <section aria-label="Shots" class="ht-plate flex shrink-0 flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm">Shots</span>
        <ul aria-label="Saved shots" class="m-0 flex list-none flex-wrap gap-2 p-0">
          {view.saved.map((shot) => {
            const missing = missingFrom(shot.content, scenes, groups);
            return (
              <li key={shot.id}>
                <button
                  type="button"
                  class={KEY}
                  aria-pressed={shot.id === draft.id}
                  title={missing ?? undefined}
                  onClick={() => model.fill(shot)}
                >
                  {shot.name}
                  {missing && <span class="text-danger-500"> ⚠</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" class={KEY} aria-label="New shot" onClick={() => model.clear()}>
          +
        </button>
        {view.savedError && <span class="text-sm text-danger-500">{view.savedError}</span>}
        {obs.configured.value.length > 1 && (
          <Choice
            label="OBS on"
            value={view.computers.obs ?? ''}
            none="Choose…"
            options={obs.configured.value.map((c) => [c.clientId, obsName(c)] as const)}
            onPick={(id) => void model.setComputers(id || null, view.computers.camera)}
          />
        )}
        {cameraClients.length > 1 && (
          <Choice
            label="Camera on"
            value={view.computers.camera ?? ''}
            none="Choose…"
            options={cameraClients.map(
              (c) => [c.clientId, cameraName(c.clientId, cameraClients.length)] as const,
            )}
            onPick={(id) => void model.setComputers(view.computers.obs, id || null)}
          />
        )}
      </div>

      {problem && <p class="m-0 text-sm text-text-muted">○ {problem}</p>}

      {view.linedUp && (
        <p class="m-0 text-sm text-brand-500" data-testid="lined-up">
          Lined up by {view.linedUp.ruleName}
        </p>
      )}
      <div aria-label="Next" role="group" class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Choice
          label="Scene"
          disabled={!connected}
          value={draft.scene}
          none="Don’t change"
          options={pairs(scenes)}
          onPick={(scene) => edit({ scene })}
        />
        {draft.scene && (
          <>
            <Choice
              label="Transition"
              disabled={!connected}
              value={draft.transition}
              none="As OBS has it"
              options={pairs(transitions)}
              onPick={(transition) => edit({ transition })}
            />
            <label class="flex items-center gap-2 text-sm">
              Duration
              <input
                class={cn(INPUT, 'w-20')}
                type="number"
                disabled={!connected}
                min="50"
                max="20000"
                step="50"
                value={draft.duration}
                onInput={(e) => edit({ duration: e.currentTarget.value })}
              />
              ms
            </label>
          </>
        )}
        <Choice
          label="Camera"
          value={draft.group}
          none="Don’t change"
          options={pairs(groups)}
          onPick={(group) => edit({ group })}
        />
        {draft.group && (
          <Choice
            label="Car"
            value={draft.car}
            options={[
              ...ROLES,
              ...cars.map((c) => [`#${c.carNumber}`, `#${c.carNumber}`] as const),
            ]}
            onPick={(car) => edit({ car: car as Draft['car'] })}
          />
        )}
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class={cn(KEY, 'min-h-10 px-8 text-sm')}
          disabled={!content || busy}
          onClick={() => void model.take()}
        >
          Take
        </button>
        {naming.value === null ? (
          <>
            {draft.id !== null && (
              <button type="button" class={KEY} disabled={busy} onClick={() => void model.save()}>
                Save
              </button>
            )}
            <button
              type="button"
              class={KEY}
              disabled={!content || busy}
              onClick={() => (naming.value = '')}
            >
              Save as…
            </button>
            {draft.id !== null && (
              <button type="button" class={KEY} disabled={busy} onClick={() => void model.remove()}>
                Delete
              </button>
            )}
          </>
        ) : (
          <form
            class="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void saveAs();
            }}
          >
            <input
              class={cn(INPUT, 'w-44')}
              aria-label="Shot name"
              maxLength={40}
              autoFocus
              value={naming.value}
              onInput={(e) => (naming.value = e.currentTarget.value)}
            />
            <button type="submit" class={KEY} disabled={busy}>
              Save shot
            </button>
            <button type="button" class={KEY} onClick={() => (naming.value = null)}>
              Cancel
            </button>
          </form>
        )}
        <div class="flex w-full items-center justify-between gap-2 sm:ml-auto sm:w-auto">
          <p class="m-0 text-sm" data-testid="on-air">
            On air:{' '}
            <strong class="text-brand-500">{(connected && state.currentScene) || '—'}</strong>
            {' · '}
            {nowShowing(current, cars)}
            {view.since !== null && (
              <span class="text-text-muted"> · {elapsed(now.value - view.since)}</span>
            )}
          </p>
          <button
            type="button"
            class={KEY}
            disabled={!view.canGoBack || busy}
            onClick={() => void model.back()}
          >
            ↩ Back
          </button>
        </div>
      </div>
      {model.failures.value.length > 0 && (
        <ul role="alert" class="m-0 list-none p-0 text-sm text-danger-500">
          {model.failures.value.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
