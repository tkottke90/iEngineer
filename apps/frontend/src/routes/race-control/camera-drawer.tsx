import type { CameraPanelState, RaceState } from '@iracing-engineer/types';
import { Settings, X } from 'lucide-preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useCameraSwitch } from '@/services/camera.service';
import { cn } from '@/utilities/cn';
import {
  clientName,
  filterCars,
  isStreamUrl,
  nowShowing,
  outcomeLine,
  pickClient,
  pushRecent,
  quickTargets,
  readCameraPrefs,
  recentChips,
  selectedGroup,
  writeCameraPref,
  type CameraPrefs,
} from './camera-drawer.utils';
import { UNKNOWN } from './driver-view.utils';

interface CameraDrawerProps {
  open: boolean;
  onClose: () => void;
  race: RaceState | null;
  camera: CameraPanelState | null;
}

const INPUT =
  'w-full rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';
const KEY = 'ht-navkey cursor-pointer px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';

/** Switches the game camera and shows the stream, beside the Spotter view (Docs/Specs/race-control-camera-drawer.md). */
export function CameraDrawer({ open, onClose, race, camera }: CameraDrawerProps) {
  const [prefs, setPrefs] = useState<CameraPrefs>(() => readCameraPrefs());
  const [query, setQuery] = useState('');
  const [pressed, setPressed] = useState<string | null>(null);
  const camera_ = useCameraSwitch();
  const pending = camera_.pending.value;
  const result = camera_.result.value;
  const switchTo = camera_.switchTo;
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const save = <K extends keyof CameraPrefs>(key: K, value: CameraPrefs[K]) => {
    setPrefs((p) => ({ ...p, [key]: value }));
    writeCameraPref(key, value);
  };

  const clients = camera?.clients ?? [];
  const groups = camera?.groups ?? [];
  const cars = camera?.cars ?? [];
  const target = pickClient(clients, prefs.clientId);
  const name = target ? clientName(target.clientId, clients.length) : 'Racing PC';
  const current = target?.current ?? null;
  const group = selectedGroup(current, prefs.recentGroups, groups);
  const canSwitch = Boolean(camera?.available && target?.available) && pending === null && group !== null;

  const switchCar = async (control: string, carNumber: string, toGroup: number | null = group) => {
    if (!target || toGroup === null) return;
    setPressed(control);
    const outcome = await switchTo({ targetClientId: target.clientId, carNumber, group: toGroup });
    setPressed(null);
    if (outcome.kind === 'result' && outcome.result.outcome === 'applied') {
      setPrefs((p) => {
        const recentGroups = pushRecent(p.recentGroups, toGroup, groups);
        writeCameraPref('recentGroups', recentGroups);
        return { ...p, recentGroups };
      });
    }
  };
  const label = (control: string, text: string) => (pressed === control ? 'Switching…' : text);

  let status: { text: string; tone: 'good' | 'bad' } | null = null;
  if (!target) status = { text: 'No racing client connected', tone: 'bad' };
  else if (!target.available) status = { text: target.reason ?? `${name} can't take a command`, tone: 'bad' };
  else if (!camera?.available) status = { text: camera?.reason ?? 'Camera unavailable', tone: 'bad' };
  else if (result) status = outcomeLine(result, name, cars, groups);

  const groupNow = current?.carNumber ?? null;

  return (
    <section
      id="camera-drawer"
      role="dialog"
      aria-modal="false"
      aria-label="Camera"
      class="ht-plate fixed inset-y-0 right-0 z-40 flex w-full flex-col gap-4 overflow-y-auto md:w-[26rem]"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="ht-plate-title">Camera</h2>
          <p class="mt-1 mb-0 text-sm">
            {name} ·{' '}
            <span class={target?.available ? 'text-brand-500' : 'text-danger-500'}>
              {target ? (target.available ? 'Ready' : (target.reason ?? 'Unavailable')) : 'Not connected'}
            </span>
            {target?.inCar && <span class="text-text-muted"> · driver in the car</span>}
          </p>
        </div>
        <button
          ref={closeButton}
          type="button"
          aria-label="Close camera"
          class="cursor-pointer rounded-theme-sm p-1 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-brand-500"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      {clients.length > 1 && (
        <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
          Client
          <select
            class={INPUT}
            value={target?.clientId}
            onChange={(e) => save('clientId', e.currentTarget.value)}
          >
            {clients.map((c) => (
              <option key={c.clientId} value={c.clientId}>
                {clientName(c.clientId, clients.length)}
                {c.available ? '' : ' (unavailable)'}
              </option>
            ))}
          </select>
        </label>
      )}

      <Stream url={prefs.streamUrl} onSave={(url) => save('streamUrl', url)} />

      <p class="m-0 text-sm">
        <span class="text-text-muted">Now showing </span>
        <span class="font-semibold">{nowShowing(current, cars)}</span>
      </p>

      <div role="group" aria-label="Quick targets" class="flex flex-wrap gap-2">
        {quickTargets(race, cars).map((t) => (
          <button
            key={t.id}
            type="button"
            title={t.title ?? undefined}
            class={cn(KEY, t.id === 'trouble' && 'text-danger-500')}
            disabled={!canSwitch || t.carNumber === null}
            onClick={() => t.carNumber && void switchCar(t.id, t.carNumber)}
          >
            {label(t.id, t.label)}
          </button>
        ))}
      </div>

      <div role="group" aria-label="Camera groups" class="flex flex-wrap items-center gap-2">
        {recentChips(prefs.recentGroups, groups).map((g) => (
          <button
            key={g.group_num}
            type="button"
            class={KEY}
            aria-pressed={g.group_num === group}
            disabled={!canSwitch || groupNow === null}
            onClick={() => groupNow && void switchCar(`group-${g.group_num}`, groupNow, g.group_num)}
          >
            {label(`group-${g.group_num}`, g.group_name)}
          </button>
        ))}
        <select
          aria-label="All camera groups"
          class={cn(INPUT, 'w-auto')}
          value={group ?? ''}
          disabled={!canSwitch || groupNow === null}
          onChange={(e) => groupNow && void switchCar('group-all', groupNow, Number(e.currentTarget.value))}
        >
          {groups.length === 0 && <option value="">No camera groups</option>}
          {groups.map((g) => (
            <option key={g.group_num} value={g.group_num}>
              {g.group_name}
            </option>
          ))}
        </select>
      </div>

      <div class="flex min-h-0 flex-col gap-2">
        <input
          type="search"
          aria-label="Find a car"
          placeholder="Find a car: number or name"
          class={INPUT}
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <ul aria-label="Cars" class="m-0 max-h-72 list-none overflow-y-auto p-0">
          {filterCars(cars, query).map((car) => (
            <li key={car.carIdx} class="border-b border-border-lo">
              <button
                type="button"
                class="flex w-full cursor-pointer items-baseline gap-3 px-2 py-1.5 text-left text-sm hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!canSwitch}
                onClick={() => void switchCar(`car-${car.carIdx}`, car.carNumber)}
              >
                <span class="w-8 text-text-muted">{car.position ? `P${car.position}` : UNKNOWN}</span>
                <span class="font-semibold">#{car.carNumber}</span>
                <span class={cn('truncate', !car.isPlayer && 'text-text-muted', car.isPlayer && 'text-brand-500')}>
                  {pressed === `car-${car.carIdx}` ? 'Switching…' : car.isPlayer ? 'Us' : car.driverName}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {status && (
        <p
          role="status"
          data-tone={status.tone}
          class={cn('m-0 text-sm', status.tone === 'good' ? 'text-brand-500' : 'text-danger-500')}
        >
          {status.text}
        </p>
      )}
    </section>
  );
}

/** The optional stream: any http(s) page in a frame, kept in this browser. */
function Stream({ url, onSave }: { url: string | null; onSave: (url: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!editing && url) {
    return (
      <div class="flex flex-col gap-1">
        <div class="relative aspect-video overflow-hidden rounded-theme-sm bg-void">
          <iframe
            title="Race stream"
            src={url}
            class="absolute inset-0 size-full border-0"
            allow="autoplay; fullscreen"
            referrerpolicy="no-referrer"
          />
        </div>
        <button
          type="button"
          aria-label="Stream settings"
          class="flex cursor-pointer items-center gap-1 self-end text-xs text-text-muted hover:text-text"
          onClick={() => setEditing(true)}
        >
          <Settings size={14} aria-hidden="true" /> Stream
        </button>
      </div>
    );
  }

  if (!editing) {
    return (
      <button type="button" class={cn(KEY, 'self-start')} onClick={() => setEditing(true)}>
        Set up a stream
      </button>
    );
  }

  return (
    <form
      aria-label="Stream settings"
      class="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        // Read the field itself: a submit can follow the last keystroke before state catches up.
        const field = e.currentTarget.elements.namedItem('stream-url');
        const value = field instanceof HTMLInputElement ? field.value.trim() : '';
        if (!isStreamUrl(value)) return setError('Enter an http or https URL');
        setError(null);
        setEditing(false);
        onSave(value);
      }}
    >
      <input
        type="url"
        name="stream-url"
        aria-label="Stream URL"
        placeholder="https://…"
        defaultValue={url ?? ''}
        class={INPUT}
      />
      {error && <p class="m-0 text-xs text-danger-500">{error}</p>}
      <p class="m-0 text-xs text-text-muted">
        Any page that plays the stream, shown in a frame and kept in this browser. Some sites refuse to be framed; a
        Twitch embed needs <code>parent={location.hostname}</code>.
      </p>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class={KEY}>
          Save
        </button>
        {url && (
          <button
            type="button"
            class={KEY}
            onClick={() => {
              setEditing(false);
              onSave(null);
            }}
          >
            Remove
          </button>
        )}
        <button type="button" class={KEY} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
