import type { CameraCar, CameraClientState, CameraGroup, CameraPanelState, RaceState } from '@iracing-engineer/types';
import { batch, signal, useComputed, useSignal, type ReadonlySignal, type Signal } from '@preact/signals';
import { Settings, X } from 'lucide-preact';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import { useCameraSwitch } from '@/services/camera.service';
import { cn } from '@/utilities/cn';
import { useStableComputed } from '@/utilities/signals';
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
import { HlsPlayer } from './hls-player';

interface CameraDrawerProps {
  open: boolean;
  onClose: () => void;
  race: ReadonlySignal<RaceState | null>;
  camera: ReadonlySignal<CameraPanelState | null>;
}

const INPUT =
  'w-full rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';
const KEY = 'ht-navkey cursor-pointer px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';

/** Switches `carNumber` to `group` (the selected group when omitted); `control` names the button pressed. */
/** How long iRacing gets to follow an applied switch before the drawer says it did not. */
const APPLY_CHECK_MS = 3_000;

type SwitchCar = (control: string, carNumber: string, group?: number) => void;

/** Switches the game camera and shows the stream, beside the Spotter view (Docs/Specs/race-control-camera-drawer.md). */
export function CameraDrawer({ open, onClose, race, camera }: CameraDrawerProps) {
  // Storage is read once; the prefs, search and last outcome outlive closing the drawer.
  const prefs = useMemo(() => signal<CameraPrefs>(readCameraPrefs()), []);
  const query = useSignal('');
  const pressed = useSignal<string | null>(null);
  const { pending, result, switchTo } = useCameraSwitch();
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

  const clients = useComputed(() => camera.value?.clients ?? []);
  // Each push brings a new array; keeping the old one while equal stops Groups re-rendering (and rewriting its open
  // dropdown) five times a second.
  const groups = useStableComputed(() => camera.value?.groups ?? []);
  const cars = useComputed(() => camera.value?.cars ?? []);
  const target = useComputed(() => pickClient(clients.value, prefs.value.clientId));
  const name = useComputed(() => (target.value ? clientName(target.value.clientId, clients.value.length) : 'Racing PC'));
  const current = useComputed(() => target.value?.current ?? null);
  const group = useComputed(() => selectedGroup(current.value, prefs.value.recentGroups, groups.value));
  const carNow = useComputed(() => current.value?.carNumber ?? null);
  const canSwitch = useComputed(
    () => Boolean(camera.value?.available && target.value?.available) && pending.value === null && group.value !== null,
  );
  const state = useComputed(() => {
    const t = target.value;
    return t ? (t.available ? 'Ready' : (t.reason ?? 'Unavailable')) : 'Not connected';
  });
  const stateClass = useComputed(() => (target.value?.available ? 'text-brand-500' : 'text-danger-500'));
  const inCar = useComputed(() => (target.value?.inCar ? ' · driver in the car' : ''));
  const showing = useComputed(() => nowShowing(current.value, cars.value));
  // An applied switch the camera has not followed after APPLY_CHECK_MS: the request, and whether the time is up.
  const awaited = useSignal<{ carNumber: string; group: number } | null>(null);
  const overdue = useSignal(false);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopCheck = useCallback(() => {
    clearTimeout(checkTimer.current);
    batch(() => {
      awaited.value = null;
      overdue.value = false;
    });
  }, [awaited, overdue]);
  useEffect(() => stopCheck, [open, stopCheck]);

  const failure = useComputed((): string | null => {
    const t = target.value;
    if (!t) return 'No racing client connected';
    if (!t.available) return t.reason ?? `${name.value} can't take a command`;
    if (!camera.value?.available) return camera.value?.reason ?? 'Camera unavailable';
    const asked = awaited.value;
    const now = current.value;
    if (asked && overdue.value && (now?.carNumber !== asked.carNumber || now.group !== asked.group)) {
      return `${name.value} applied it, but iRacing still shows ${showing.value}`;
    }
    return result.value ? outcomeLine(result.value, name.value) : null;
  });

  const save = <K extends keyof CameraPrefs>(key: K, value: CameraPrefs[K]) => {
    prefs.value = { ...prefs.peek(), [key]: value };
    writeCameraPref(key, value);
  };

  const switchCar: SwitchCar = async (control, carNumber, toGroup = group.peek() ?? undefined) => {
    const t = target.peek();
    if (!t || toGroup === undefined) return;
    stopCheck();
    pressed.value = control;
    const outcome = await switchTo({ targetClientId: t.clientId, carNumber, group: toGroup });
    const applied = outcome.kind === 'result' && outcome.result.outcome === 'applied';
    const recentGroups = applied ? pushRecent(prefs.peek().recentGroups, toGroup, groups.peek()) : null;
    batch(() => {
      pressed.value = null;
      if (recentGroups) prefs.value = { ...prefs.peek(), recentGroups };
      if (applied) awaited.value = { carNumber, group: toGroup };
    });
    if (recentGroups) writeCameraPref('recentGroups', recentGroups);
    if (applied) {
      checkTimer.current = setTimeout(() => {
        overdue.value = true;
      }, APPLY_CHECK_MS);
    }
  };

  if (!open) return null;

  return (
    // A non-modal <dialog> (rendered open, never showModal()): the page beside it stays live and usable. The resets
    // undo the browser's dialog defaults: left:0 and margin:auto would pin it left and centre it, height:fit-content
    // would shrink it, and the white background and border would cover the plate.
    <dialog
      open
      id="camera-drawer"
      aria-label="Camera"
      class="ht-plate fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-auto max-h-none w-[90%] max-w-none flex-col gap-4 overflow-y-auto border-0 bg-transparent text-text md:w-[50%]"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="ht-plate-title">Camera</h2>
          <p class="mt-1 mb-0 text-sm">
            {name} · <span class={stateClass}>{state}</span>
            <span class="text-text-muted">{inCar}</span>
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

      <ClientPicker clients={clients} target={target} onPick={(id) => save('clientId', id)} />

      <Stream prefs={prefs} onSave={(url) => save('streamUrl', url)} />

      <NowShowing value={showing} />
      <FailureLine text={failure} />

      <QuickTargets race={race} cars={cars} canSwitch={canSwitch} pressed={pressed} onSwitch={switchCar} />
      <Groups
        prefs={prefs}
        groups={groups}
        group={group}
        carNow={carNow}
        canSwitch={canSwitch}
        pressed={pressed}
        onSwitch={switchCar}
      />
      <Cars cars={cars} query={query} canSwitch={canSwitch} pressed={pressed} onSwitch={switchCar} />
    </dialog>
  );
}

const label = (pressed: ReadonlySignal<string | null>, control: string, text: string) =>
  pressed.value === control ? 'Switching…' : text;

function ClientPicker({
  clients,
  target,
  onPick,
}: {
  clients: ReadonlySignal<CameraClientState[]>;
  target: ReadonlySignal<CameraClientState | null>;
  onPick: (clientId: string) => void;
}) {
  const list = clients.value;
  if (list.length <= 1) return null;
  return (
    <label class="flex items-center gap-2 text-xs font-semibold tracking-widest text-text-muted uppercase">
      Client
      <select class={INPUT} value={target.value?.clientId} onChange={(e) => onPick(e.currentTarget.value)}>
        {list.map((c) => (
          <option key={c.clientId} value={c.clientId}>
            {clientName(c.clientId, list.length)}
            {c.available ? '' : ' (unavailable)'}
          </option>
        ))}
      </select>
    </label>
  );
}

interface SwitchProps {
  canSwitch: ReadonlySignal<boolean>;
  pressed: ReadonlySignal<string | null>;
  onSwitch: SwitchCar;
}

function QuickTargets({
  race,
  cars,
  canSwitch,
  pressed,
  onSwitch,
}: SwitchProps & { race: ReadonlySignal<RaceState | null>; cars: ReadonlySignal<CameraCar[]> }) {
  return (
    <div role="group" aria-label="Quick targets" class="flex flex-wrap gap-2">
      {quickTargets(race.value, cars.value).map((t) => (
        <button
          key={t.id}
          type="button"
          title={t.title ?? undefined}
          class={cn(KEY, t.id === 'trouble' && 'text-danger-500')}
          disabled={!canSwitch.value || t.carNumber === null}
          onClick={() => t.carNumber && onSwitch(t.id, t.carNumber)}
        >
          {label(pressed, t.id, t.label)}
        </button>
      ))}
    </div>
  );
}

function Groups({
  prefs,
  groups,
  group,
  carNow,
  canSwitch,
  pressed,
  onSwitch,
}: SwitchProps & {
  prefs: ReadonlySignal<CameraPrefs>;
  groups: ReadonlySignal<CameraGroup[]>;
  group: ReadonlySignal<number | null>;
  carNow: ReadonlySignal<string | null>;
}) {
  const car = carNow.value;
  const disabled = !canSwitch.value || car === null;
  return (
    <div role="group" aria-label="Camera groups" class="flex flex-wrap items-center gap-2">
      {recentChips(prefs.value.recentGroups, groups.value).map((g) => (
        <button
          key={g.group_num}
          type="button"
          class={KEY}
          aria-pressed={g.group_num === group.value}
          disabled={disabled}
          onClick={() => car && onSwitch(`group-${g.group_num}`, car, g.group_num)}
        >
          {label(pressed, `group-${g.group_num}`, g.group_name)}
        </button>
      ))}
      <select
        aria-label="All camera groups"
        class={cn(INPUT, 'w-auto')}
        // Strings, as the DOM holds them: Preact compares with !==, so a number is written again on every render.
        value={group.value === null ? '' : String(group.value)}
        disabled={disabled}
        onChange={(e) => car && onSwitch('group-all', car, Number(e.currentTarget.value))}
      >
        {groups.value.length === 0 && <option value="">No camera groups</option>}
        {groups.value.map((g) => (
          <option key={g.group_num} value={String(g.group_num)}>
            {g.group_name}
          </option>
        ))}
      </select>
    </div>
  );
}

function Cars({
  cars,
  query,
  canSwitch,
  pressed,
  onSwitch,
}: SwitchProps & { cars: ReadonlySignal<CameraCar[]>; query: Signal<string> }) {
  return (
    <div class="flex min-h-0 flex-col gap-2">
      <input
        type="search"
        aria-label="Find a car"
        placeholder="Find a car: number or name"
        class={INPUT}
        value={query}
        onInput={(e) => {
          query.value = e.currentTarget.value;
        }}
      />
      <ul aria-label="Cars" class="m-0 max-h-72 list-none overflow-y-auto p-0">
        {filterCars(cars.value, query.value).map((car) => (
          <CarRow
            key={car.carIdx}
            carIdx={car.carIdx}
            carNumber={car.carNumber}
            position={car.position ? `P${car.position}` : UNKNOWN}
            label={label(pressed, `car-${car.carIdx}`, car.isPlayer ? 'Us' : car.driverName)}
            isUs={car.isPlayer}
            disabled={!canSwitch.value}
            onSwitch={onSwitch}
          />
        ))}
      </ul>
    </div>
  );
}

interface CarRowProps {
  carIdx: number;
  carNumber: string;
  position: string;
  /** The driver, `Us`, or `Switching…` while this car's switch is in flight. */
  label: string;
  isUs: boolean;
  disabled: boolean;
  onSwitch: SwitchCar;
}

/** One car in the list. */
function CarRow({ carIdx, carNumber, position, label, isUs, disabled, onSwitch }: CarRowProps) {
  return (
    <li class="border-b border-border-lo">
      <button
        type="button"
        class="flex w-full cursor-pointer items-baseline gap-3 px-2 py-1.5 text-left text-sm hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-50"
        disabled={disabled}
        onClick={() => onSwitch(`car-${carIdx}`, carNumber)}
      >
        <span class="w-8 text-text-muted">{position}</span>
        <span class="font-semibold">#{carNumber}</span>
        <span class={cn('truncate', isUs ? 'text-brand-500' : 'text-text-muted')}>{label}</span>
      </button>
    </li>
  );
}

/** What the camera shows, from the client's telemetry: a change flashes green, which is how a switch is confirmed. */
function NowShowing({ value }: { value: ReadonlySignal<string> }) {
  const previous = useRef<string | null>(null);
  const flashes = useRef(0);
  const now = value.value;
  if (previous.current !== null && previous.current !== now) flashes.current++;
  previous.current = now;
  return (
    <p class="m-0 text-sm">
      <span class="text-text-muted">Now showing </span>
      {/* A new key is a new element, which restarts the animation. */}
      <span
        key={flashes.current}
        data-flash={flashes.current > 0 || undefined}
        class={cn('font-semibold', flashes.current > 0 && 'motion-safe:animate-confirm')}
      >
        {now}
      </span>
    </p>
  );
}

/** Why the last switch failed, or why none can be made; nothing when all is well. */
function FailureLine({ text }: { text: ReadonlySignal<string | null> }) {
  const shown = useComputed(() => text.value !== null);
  if (!shown.value) return null;
  return (
    <p role="status" class="m-0 text-sm text-danger-500">
      {text}
    </p>
  );
}

/** The optional stream: an HLS URL, kept in this browser. */
function Stream({ prefs, onSave }: { prefs: ReadonlySignal<CameraPrefs>; onSave: (url: string | null) => void }) {
  const streamUrl = useComputed(() => prefs.value.streamUrl);
  const editing = useSignal(false);
  const error = useSignal<string | null>(null);
  const url = streamUrl.value;

  if (!editing.value && url) {
    return (
      <HlsPlayer
        url={url}
        actions={
          <button
            type="button"
            aria-label="Stream settings"
            class="flex cursor-pointer items-center gap-1 text-xs text-text-muted hover:text-text"
            onClick={() => {
              editing.value = true;
            }}
          >
            <Settings size={14} aria-hidden="true" /> Stream
          </button>
        }
      />
    );
  }

  if (!editing.value) {
    return (
      <button type="button" class={cn(KEY, 'self-start')} onClick={() => {
            editing.value = true;
          }}>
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
        if (!isStreamUrl(value)) {
          error.value = 'Enter an http or https URL';
          return;
        }
        batch(() => {
          error.value = null;
          editing.value = false;
        });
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
      {error.value && <p class="m-0 text-xs text-danger-500">{error}</p>}
      <p class="m-0 text-xs text-text-muted">
        An HLS stream URL (.m3u8), kept in this browser.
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
              editing.value = false;
              onSave(null);
            }}
          >
            Remove
          </button>
        )}
        <button
          type="button"
          class={KEY}
          onClick={() => {
            editing.value = false;
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
