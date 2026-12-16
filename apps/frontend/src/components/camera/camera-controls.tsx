import type { CameraCar, CameraClientState, CameraGroup, RaceState } from '@iracing-engineer/types';
import { batch, useComputed, useSignal, type ReadonlySignal, type Signal } from '@preact/signals';
import { Settings } from 'lucide-preact';
import { useRef } from 'preact/hooks';
import { UNKNOWN } from '@/routes/race-control/driver-view.utils';
import { cn } from '@/utilities/cn';
import { clientName, filterCars, isStreamUrl, quickTargets, recentChips, type CameraPrefs } from './camera.utils';
import { HlsPlayer } from './hls-player';
import type { SwitchCar } from './use-camera-control';

// The camera control's pieces; the Camera drawer and Stream Overview lay them out (Docs/Specs/stream-control-overview.md).

export const INPUT =
  'w-full rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';
export const KEY = 'ht-navkey cursor-pointer px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';

const label = (pressed: ReadonlySignal<string | null>, control: string, text: string) =>
  pressed.value === control ? 'Switching…' : text;

export function ClientPicker({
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

export function QuickTargets({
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

/** The drawer's groups: the recent ones as chips, then every group in a dropdown. */
export function RecentGroups({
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

export function Cars({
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
export function NowShowing({ value }: { value: ReadonlySignal<string> }) {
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
export function FailureLine({ text }: { text: ReadonlySignal<string | null> }) {
  const shown = useComputed(() => text.value !== null);
  if (!shown.value) return null;
  return (
    <p role="status" class="m-0 text-sm text-danger-500">
      {text}
    </p>
  );
}

/** The optional stream: an HLS URL, kept in this browser. */
export function Stream({ prefs, onSave }: { prefs: ReadonlySignal<CameraPrefs>; onSave: (url: string | null) => void }) {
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
