import {
  isStreamUrl,
  type CameraCar,
  type CameraClientState,
  type CameraGroup,
  type CarState,
  type RaceState,
} from '@iracing-engineer/types';
import { batch, useComputed, useSignal, type ReadonlySignal, type Signal } from '@preact/signals';
import { Settings } from 'lucide-preact';
import { useRef } from 'preact/hooks';
import { UNKNOWN } from '@/routes/race-control/driver-view.utils';
import {
  gapText,
  STATUS_LABEL,
  STATUS_TONE_CLASS,
  statusTone,
} from '@/routes/race-control/spotter-view.utils';
import type { Outcome } from '@/models/overlay-list.model';
import { cn } from '@/utilities/cn';
import {
  clientName,
  filterCars,
  quickTargets,
  recentChips,
  type CameraPrefs,
  type StreamChoice,
} from './camera.utils';
import { HlsPlayer } from './hls-player';
import type { SwitchCar } from './use-camera-control';

// The camera control's pieces; the Camera drawer and Stream Overview lay them out (Docs/Specs/stream-control-overview.md).

export const INPUT =
  'w-full rounded-theme border border-border bg-surface-alt px-2 py-1 text-sm text-text focus-visible:outline-1 focus-visible:outline-brand-500';
export const KEY =
  'ht-navkey cursor-pointer px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';
/** A race-day tap on a phone (M6, Docs/Specs/schedule-phone.md §2): at least 40 px tall below md. */
export const TOUCH_KEY = `${KEY} min-h-10 md:min-h-0`;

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
      <select
        class={INPUT}
        value={target.value?.clientId}
        onChange={(e) => onPick(e.currentTarget.value)}
      >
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

export const FOLLOW_BUTTONS = [
  ['exciting', 'Most exciting'],
  ['incident', 'Crashes'],
] as const;

export function QuickTargets({
  race,
  cars,
  canSwitch,
  pressed,
  onSwitch,
  followSupported,
}: SwitchProps & {
  race: ReadonlySignal<RaceState | null>;
  cars: ReadonlySignal<CameraCar[]>;
  followSupported: ReadonlySignal<boolean>;
}) {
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
      {FOLLOW_BUTTONS.map(([target, text]) => (
        <button
          key={target}
          type="button"
          title={
            followSupported.value
              ? 'iRacing picks the car'
              : 'Update the desktop client to use this'
          }
          class={KEY}
          disabled={!canSwitch.value || !followSupported.value}
          onClick={() => onSwitch(target, { follow: target })}
        >
          {label(pressed, target, text)}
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

/** Every group as a button, the current one pressed: Stream Overview has room for all of them. */
export function AllGroups({
  groups,
  group,
  carNow,
  canSwitch,
  pressed,
  onSwitch,
}: SwitchProps & {
  groups: ReadonlySignal<CameraGroup[]>;
  group: ReadonlySignal<number | null>;
  carNow: ReadonlySignal<string | null>;
}) {
  const car = carNow.value;
  const disabled = !canSwitch.value || car === null;
  return (
    <div role="group" aria-label="Camera groups" class="flex flex-wrap gap-2">
      {groups.value.map((g) => (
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
    </div>
  );
}

interface CarsOptions {
  /** The race, for each car's gap to the leader and its status (Stream Overview). */
  detail?: ReadonlySignal<RaceState | null>;
  /** The car shown now, highlighted. */
  current?: ReadonlySignal<string | null>;
  /** From lg the list takes the rest of its column's height and scrolls in it. */
  fill?: boolean;
}

export function Cars({
  cars,
  query,
  canSwitch,
  pressed,
  onSwitch,
  detail,
  current,
  fill,
}: SwitchProps & CarsOptions & { cars: ReadonlySignal<CameraCar[]>; query: Signal<string> }) {
  const field = detail?.value?.field ?? null;
  const leader = field ? (Object.values(field).find((c) => c.position === 1) ?? null) : null;
  const shown = current?.value ?? null;
  return (
    <div class={cn('flex min-h-0 flex-col gap-2', fill && 'lg:flex-1')}>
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
      <ul
        aria-label="Cars"
        class={cn(
          'm-0 list-none overflow-y-auto p-0',
          fill ? 'max-h-72 lg:max-h-none lg:flex-1' : 'max-h-72',
        )}
      >
        {filterCars(cars.value, query.value).map((car) => (
          <CarRow
            key={car.carIdx}
            carIdx={car.carIdx}
            carNumber={car.carNumber}
            position={car.position ? `P${car.position}` : UNKNOWN}
            label={label(pressed, `car-${car.carIdx}`, car.isPlayer ? 'Us' : car.driverName)}
            isUs={car.isPlayer}
            isCurrent={shown !== null && car.carNumber === shown}
            detail={field ? carDetail(field[car.carIdx], leader) : null}
            disabled={!canSwitch.value}
            onSwitch={onSwitch}
          />
        ))}
      </ul>
    </div>
  );
}

interface CarDetail {
  gap: string;
  status: string;
  statusClass: string;
}

/** Gap to the leader (blank for the leader) and status, worded as in Standings. */
function carDetail(car: CarState | undefined, leader: CarState | null): CarDetail {
  if (!car) return { gap: '', status: '', statusClass: '' };
  return {
    gap: car.position === 1 || !leader ? '' : gapText(leader, car),
    status: STATUS_LABEL[car.status] ?? '',
    statusClass: STATUS_TONE_CLASS[statusTone(car.status)],
  };
}

interface CarRowProps {
  carIdx: number;
  carNumber: string;
  position: string;
  /** The driver, `Us`, or `Switching…` while this car's switch is in flight. */
  label: string;
  isUs: boolean;
  /** The car the camera shows now. */
  isCurrent: boolean;
  detail: CarDetail | null;
  disabled: boolean;
  onSwitch: SwitchCar;
}

/** One car in the list. */
function CarRow({
  carIdx,
  carNumber,
  position,
  label,
  isUs,
  isCurrent,
  detail,
  disabled,
  onSwitch,
}: CarRowProps) {
  return (
    <li
      class={cn('border-b border-border-lo', isCurrent && 'bg-brand-900')}
      data-current={isCurrent || undefined}
    >
      <button
        type="button"
        class="flex w-full cursor-pointer items-baseline gap-3 px-2 py-1.5 text-left text-sm hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-50"
        disabled={disabled}
        onClick={() => onSwitch(`car-${carIdx}`, carNumber)}
      >
        <span class="w-8 shrink-0 text-text-muted">{position}</span>
        <span class="shrink-0 font-semibold">#{carNumber}</span>
        <span class={cn('min-w-0 flex-1 truncate', isUs ? 'text-brand-500' : 'text-text-muted')}>
          {label}
        </span>
        {detail && <span class="shrink-0 tabular-nums">{detail.gap}</span>}
        {detail && (
          <span
            class={cn(
              'w-8 shrink-0 text-right text-xs font-bold tracking-widest',
              detail.statusClass,
            )}
          >
            {detail.status}
          </span>
        )}
      </button>
    </li>
  );
}

/** What the camera shows, from the client's telemetry: a change flashes green, which is how a switch is confirmed. */
export function NowShowing({ value }: { value: ReadonlySignal<string> }) {
  const previous = useRef<string | null>(null);
  const flashes = useRef(0);
  const now = value.value;
  // The first camera to arrive (from `—`, before the data loaded) is not a switch.
  if (previous.current !== null && previous.current !== UNKNOWN && previous.current !== now)
    flashes.current++;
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

/**
 * The optional stream (Docs/Specs/preferences.md §3): an HLS URL, the account's or this browser's own. Saving goes to
 * the account unless "Only this browser" is ticked; Remove clears the one playing.
 */
export function Stream({
  stream,
  onSave,
}: {
  stream: ReadonlySignal<StreamChoice>;
  onSave: (url: string | null, browserOnly: boolean) => Promise<Outcome<unknown>>;
}) {
  const editing = useSignal(false);
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const { url, source } = stream.value;

  const run = async (next: string | null, browserOnly: boolean) => {
    batch(() => {
      busy.value = true;
      error.value = null;
    });
    const outcome = await onSave(next, browserOnly);
    batch(() => {
      busy.value = false;
      if (outcome.ok) editing.value = false;
      else error.value = outcome.message;
    });
  };

  if (!editing.value && url) {
    return (
      <HlsPlayer
        url={url}
        actions={
          <span class="flex items-center gap-2">
            {source === 'browser' && <span class="text-xs text-text-muted">this browser</span>}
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
          </span>
        }
      />
    );
  }

  if (!editing.value) {
    return (
      <button
        type="button"
        class={cn(KEY, 'self-start')}
        onClick={() => {
          editing.value = true;
        }}
      >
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
        // Read the fields themselves: a submit can follow the last keystroke before state catches up.
        const form = e.currentTarget;
        const field = form.elements.namedItem('stream-url');
        const only = form.elements.namedItem('browser-only');
        const value = field instanceof HTMLInputElement ? field.value.trim() : '';
        if (!isStreamUrl(value)) {
          error.value = 'Enter an http or https URL';
          return;
        }
        void run(value, only instanceof HTMLInputElement && only.checked);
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
      <label class="flex items-center gap-2 text-xs text-text">
        <input type="checkbox" name="browser-only" defaultChecked={source === 'browser'} />
        Only this browser
      </label>
      {error.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error}
        </p>
      )}
      <p class="m-0 text-xs text-text-muted">
        An HLS stream URL (.m3u8), played in every browser you sign in to unless one has its own.
      </p>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class={KEY} disabled={busy.value}>
          Save
        </button>
        {url && (
          <button
            type="button"
            class={KEY}
            disabled={busy.value}
            onClick={() => void run(null, false)}
          >
            Remove
          </button>
        )}
        <button
          type="button"
          class={KEY}
          onClick={() => {
            batch(() => {
              editing.value = false;
              error.value = null;
            });
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
