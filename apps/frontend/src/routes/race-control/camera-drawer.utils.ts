import type { CameraCar, CameraClientState, CameraCurrent, CameraGroup, CarState, RaceState } from '@iracing-engineer/types';
import type { CameraSwitchResult } from '@/services/camera.service';
import { classNeighbours, UNKNOWN } from './driver-view.utils';
import { browserStorage } from './pit-plan.utils';
import { troubleCars } from './spotter-view.utils';

// The Camera drawer: Docs/Specs/race-control-camera-drawer.md.

export type QuickTargetId = 'us' | 'ahead' | 'behind' | 'leader' | 'trouble';

export interface QuickTarget {
  id: QuickTargetId;
  label: string;
  /** Null when the car is unknown or not in the camera's car list. */
  carNumber: string | null;
  title: string | null;
}

/** One-tap targets: us, the cars around us in class, the leader and the first car in trouble. */
export function quickTargets(race: RaceState | null, cameraCars: CameraCar[]): QuickTarget[] {
  const known = new Set(cameraCars.map((c) => c.carNumber));
  const target = (id: QuickTargetId, label: string, car: CarState | null | undefined): QuickTarget => {
    const ok = car && known.has(car.carNumber);
    return { id, label, carNumber: ok ? car.carNumber : null, title: ok ? `#${car.carNumber} ${car.driverName}` : null };
  };

  const hero = race?.hero ?? null;
  const field = Object.values(race?.field ?? {});
  const neighbours = race ? classNeighbours(race) : { ahead: null, behind: null };
  const leader = hero
    ? field.find((c) => c.carClassId === hero.carClassId && c.classPosition === 1)
    : field.find((c) => c.position === 1);
  const trouble = race ? troubleCars(race)[0] : undefined;

  const targets = [
    target('us', 'Us', hero ? (race?.field[hero.carIdx] ?? hero) : null),
    target('ahead', 'Ahead', neighbours.ahead?.car),
    target('behind', 'Behind', neighbours.behind?.car),
    target('leader', 'Leader', leader),
  ];
  if (trouble) targets.push(target('trouble', `#${trouble.carNumber}`, trouble));
  return targets;
}

/** A racing client has no friendly name: its id tells several apart. */
export function clientName(clientId: string, clientCount: number): string {
  return clientCount > 1 ? `Racing PC ${clientId.slice(0, 6)}` : 'Racing PC';
}

/** The stored client while it is connected, else the first that can take a command, else the first. */
export function pickClient(clients: CameraClientState[], storedId: string | null): CameraClientState | null {
  return clients.find((c) => c.clientId === storedId) ?? clients.find((c) => c.available) ?? clients[0] ?? null;
}

const has = (groups: CameraGroup[], group: number) => groups.some((g) => g.group_num === group);

/** The group a switch uses: what the client shows now, else the most recent, else the first. */
export function selectedGroup(current: CameraCurrent | null, recent: number[], groups: CameraGroup[]): number | null {
  if (current && has(groups, current.group)) return current.group;
  return recent.find((g) => has(groups, g)) ?? groups[0]?.group_num ?? null;
}

const RECENT_MAX = 4;

/** The recent groups with `group` first, without duplicates or groups the session no longer has. */
export function pushRecent(recent: number[], group: number, groups: CameraGroup[]): number[] {
  return [group, ...recent.filter((g) => g !== group)].filter((g) => has(groups, g)).slice(0, RECENT_MAX);
}

export function recentChips(recent: number[], groups: CameraGroup[]): CameraGroup[] {
  return recent.flatMap((g) => groups.filter((group) => group.group_num === g));
}

export function filterCars(cars: CameraCar[], query: string): CameraCar[] {
  const q = query.trim().toLowerCase();
  if (!q) return cars;
  return cars.filter((c) => c.carNumber.includes(q) || c.driverName.toLowerCase().includes(q));
}

function carLabel(carNumber: string, cars: CameraCar[]): string {
  const car = cars.find((c) => c.carNumber === carNumber);
  if (!car) return `#${carNumber}`;
  return `#${carNumber} ${car.isPlayer ? 'Us' : car.driverName}`;
}

/** "#7 Us · TV1", from the client's own live camera values. */
export function nowShowing(current: CameraCurrent | null, cars: CameraCar[]): string {
  if (!current) return UNKNOWN;
  const car = current.carNumber === null ? UNKNOWN : carLabel(current.carNumber, cars);
  return `${car} · ${current.groupName ?? UNKNOWN}`;
}

const withReason = (text: string, reason: string | null) => (reason ? `${text}: ${reason}` : text);

/** The last switch's outcome, worded for the spotter. */
export function outcomeLine(
  switched: CameraSwitchResult,
  client: string,
  cars: CameraCar[],
  groups: CameraGroup[],
): { text: string; tone: 'good' | 'bad' } {
  if (switched.kind === 'no_reply') return { text: 'No reply from the server', tone: 'bad' };
  if (switched.kind === 'not_connected') return { text: 'Not connected to the server', tone: 'bad' };

  const { outcome, reason, carNumber, group } = switched.result;
  const bad = (text: string) => ({ text, tone: 'bad' as const });
  switch (outcome) {
    case 'applied': {
      const groupName = groups.find((g) => g.group_num === group)?.group_name ?? `group ${group}`;
      return { text: `Applied · ${carLabel(carNumber, cars)} · ${groupName}`, tone: 'good' };
    }
    case 'rejected':
      return bad(withReason('Refused', reason));
    case 'disabled':
      return bad(`Camera control is off on ${client}`);
    case 'driving':
      return bad('Driver is in the car');
    case 'unsupported':
      return bad(`${client} can't switch cameras`);
    case 'not_connected':
      return bad(`${client} is not connected`);
    case 'not_delivered':
      return bad(`${client} didn't receive it`);
    case 'timeout':
      return bad(`No answer from ${client}`);
    case 'invalid':
      return bad(withReason('Invalid request', reason));
    case 'error':
      return bad(withReason('Error', reason));
  }
}

/** Only http and https: the URL becomes a frame's source. */
export function isStreamUrl(text: string): boolean {
  try {
    const { protocol } = new URL(text.trim());
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

// ---- Per-browser preferences ----

export interface CameraPrefs {
  streamUrl: string | null;
  recentGroups: number[];
  clientId: string | null;
}

const KEYS: Record<keyof CameraPrefs, string> = {
  streamUrl: 'iengineer.camera.stream-url',
  recentGroups: 'iengineer.camera.recent-groups',
  clientId: 'iengineer.camera.client',
};

type PrefStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function read(storage: PrefStore | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function readCameraPrefs(storage: PrefStore | null = browserStorage()): CameraPrefs {
  const url = read(storage, KEYS.streamUrl);
  let recent: unknown = [];
  try {
    recent = JSON.parse(read(storage, KEYS.recentGroups) ?? '[]');
  } catch {
    // Defaults below.
  }
  return {
    streamUrl: url !== null && isStreamUrl(url) ? url : null,
    recentGroups: Array.isArray(recent) ? recent.filter((g): g is number => Number.isInteger(g)) : [],
    clientId: read(storage, KEYS.clientId),
  };
}

export function writeCameraPref<K extends keyof CameraPrefs>(
  key: K,
  value: CameraPrefs[K],
  storage: PrefStore | null = browserStorage(),
): void {
  try {
    if (value === null) storage?.removeItem(KEYS[key]);
    else storage?.setItem(KEYS[key], typeof value === 'string' ? value : JSON.stringify(value));
  } catch {
    // Not remembered; it still applies on this page.
  }
}
