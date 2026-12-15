import type {
  CameraActionResult,
  CameraCar,
  CameraClientState,
  CameraGroup,
  CarState,
  HeroState,
  RaceState,
} from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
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
} from './camera-drawer.utils';

function car(over: Partial<CarState>): CarState {
  return { carClassId: 1, status: 'racing', position: 1, classPosition: 1, gapToLeader: 0, lastLapTime: 100, bestLapTime: 99, ...over } as CarState;
}

function race(cars: CarState[], heroIdx: number | null): RaceState {
  const field = Object.fromEntries(cars.map((c) => [c.carIdx, c]));
  const hero = heroIdx === null ? null : ({ ...field[heroIdx] } as HeroState);
  return { session: {}, field, hero, signals: { activeBattles: [], gaps: [], pitWindowOpen: false } } as unknown as RaceState;
}

const camCar = (carIdx: number, carNumber: string, driverName: string, isPlayer = false): CameraCar => ({
  carIdx,
  carNumber,
  driverName,
  position: null,
  isPlayer,
});

// Class 1: Hansen P1, us P2, Ruiz P3 (stopped). Kato leads class 2 overall.
const FIELD = [
  car({ carIdx: 12, carNumber: '12', driverName: 'Hansen', position: 2, classPosition: 1, gapToLeader: 1 }),
  car({ carIdx: 7, carNumber: '7', driverName: 'Kottke', position: 3, classPosition: 2, gapToLeader: 3 }),
  car({ carIdx: 88, carNumber: '88', driverName: 'Ruiz', position: 4, classPosition: 3, gapToLeader: 5, status: 'stopped' }),
  car({ carIdx: 31, carNumber: '31', driverName: 'Kato', carClassId: 2, position: 1, classPosition: 1 }),
];
const CAM_CARS = [camCar(31, '31', 'Kato'), camCar(12, '12', 'Hansen'), camCar(7, '7', 'Kottke', true), camCar(88, '88', 'Ruiz')];
const GROUPS: CameraGroup[] = [
  { group_num: 9, group_name: 'TV1' },
  { group_num: 14, group_name: 'Chase' },
  { group_num: 2, group_name: 'Cockpit' },
  { group_num: 20, group_name: 'Blimp' },
  { group_num: 21, group_name: 'Pit Lane' },
];

const client = (clientId: string, available: boolean): CameraClientState => ({
  clientId,
  platform: 'windows',
  available,
  reason: available ? null : 'Camera control is off on this PC',
  inCar: false,
  current: null,
});

describe('quickTargets', () => {
  const byId = (r: RaceState | null, cars = CAM_CARS) => Object.fromEntries(quickTargets(r, cars).map((t) => [t.id, t]));

  it('targets us, the cars ahead and behind in class, the class leader and the first car in trouble', () => {
    expect(quickTargets(race(FIELD, 7), CAM_CARS)).toEqual([
      { id: 'us', label: 'Us', carNumber: '7', title: '#7 Kottke' },
      { id: 'ahead', label: 'Ahead', carNumber: '12', title: '#12 Hansen' },
      { id: 'behind', label: 'Behind', carNumber: '88', title: '#88 Ruiz' },
      { id: 'leader', label: 'Leader', carNumber: '12', title: '#12 Hansen' },
      { id: 'trouble', label: '#88', carNumber: '88', title: '#88 Ruiz' },
    ]);
  });

  it('has no car ahead when we lead the class', () => {
    const field = [car({ carIdx: 7, carNumber: '7', driverName: 'Kottke', classPosition: 1 }), FIELD[2]];
    expect(byId(race(field, 7)).ahead.carNumber).toBeNull();
  });

  it('has no car behind when we are last in class', () => {
    expect(byId(race(FIELD.slice(0, 2), 7)).behind.carNumber).toBeNull();
  });

  it('takes the overall leader without a player car, and has no us, ahead or behind', () => {
    const t = byId(race(FIELD, null));
    expect(t.leader.carNumber).toBe('31');
    expect([t.us.carNumber, t.ahead.carNumber, t.behind.carNumber]).toEqual([null, null, null]);
  });

  it('leaves out the trouble button when no car is in trouble', () => {
    const calm = FIELD.map((c) => ({ ...c, status: 'racing' as const }));
    expect(byId(race(calm, 7)).trouble).toBeUndefined();
  });

  it('has no car for a target missing from the camera car list', () => {
    expect(byId(race(FIELD, 7), CAM_CARS.filter((c) => c.carNumber !== '12')).ahead.carNumber).toBeNull();
  });

  it('has no cars without a race state', () => {
    expect(quickTargets(null, CAM_CARS).every((t) => t.carNumber === null)).toBe(true);
  });
});

describe('clientName', () => {
  it('is Racing PC when it is the only client', () => {
    expect(clientName('c0ffee12-3456', 1)).toBe('Racing PC');
  });

  it('adds the first 6 characters of the id when there are several', () => {
    expect(clientName('c0ffee12-3456', 2)).toBe('Racing PC c0ffee');
  });
});

describe('pickClient', () => {
  const clients = [client('a', false), client('b', true), client('c', true)];

  it('keeps the stored client while it is connected', () => {
    expect(pickClient(clients, 'c')?.clientId).toBe('c');
  });

  it('falls back to the first available client when the stored one has gone', () => {
    expect(pickClient(clients, 'gone')?.clientId).toBe('b');
  });

  it('takes the first client when none is available', () => {
    expect(pickClient([client('a', false), client('z', false)], null)?.clientId).toBe('a');
  });

  it('is null without clients', () => {
    expect(pickClient([], 'a')).toBeNull();
  });
});

describe('selectedGroup', () => {
  const current = { carIdx: 7, carNumber: '7', group: 14, groupName: 'Chase', camera: 1 };

  it('is the group the client shows now', () => {
    expect(selectedGroup(current, [2], GROUPS)).toBe(14);
  });

  it('is the most recent group when the client shows nothing known', () => {
    expect(selectedGroup(null, [99, 2], GROUPS)).toBe(2);
    expect(selectedGroup({ ...current, group: 99 }, [2], GROUPS)).toBe(2);
  });

  it('is the first group without a current or recent one', () => {
    expect(selectedGroup(null, [], GROUPS)).toBe(9);
  });

  it('is null without groups', () => {
    expect(selectedGroup(null, [9], [])).toBeNull();
  });
});

describe('pushRecent', () => {
  it('puts the group first', () => {
    expect(pushRecent([9, 14], 2, GROUPS)).toEqual([2, 9, 14]);
  });

  it('moves a group already in the list to the front', () => {
    expect(pushRecent([9, 14, 2], 2, GROUPS)).toEqual([2, 9, 14]);
  });

  it('keeps 4 at most', () => {
    expect(pushRecent([9, 14, 2, 20], 21, GROUPS)).toEqual([21, 9, 14, 2]);
  });

  it('drops groups the session no longer has', () => {
    expect(pushRecent([99, 9], 14, GROUPS)).toEqual([14, 9]);
  });
});

describe('recentChips', () => {
  it('lists the recent groups the session has, in order', () => {
    expect(recentChips([2, 99, 9], GROUPS).map((g) => g.group_name)).toEqual(['Cockpit', 'TV1']);
  });
});

describe('filterCars', () => {
  it('keeps every car for an empty query', () => {
    expect(filterCars(CAM_CARS, '  ')).toHaveLength(4);
  });

  it('matches the car number', () => {
    expect(filterCars(CAM_CARS, '88').map((c) => c.carNumber)).toEqual(['88']);
  });

  it('matches the driver name, ignoring case', () => {
    expect(filterCars(CAM_CARS, 'han').map((c) => c.driverName)).toEqual(['Hansen']);
  });
});

describe('nowShowing', () => {
  it('names the car and the group, with Us for our car', () => {
    expect(nowShowing({ carIdx: 7, carNumber: '7', group: 9, groupName: 'TV1', camera: 1 }, CAM_CARS)).toBe('#7 Us · TV1');
    expect(nowShowing({ carIdx: 12, carNumber: '12', group: 9, groupName: 'TV1', camera: 1 }, CAM_CARS)).toBe(
      '#12 Hansen · TV1',
    );
  });

  it('shows unknown parts as a dash', () => {
    expect(nowShowing({ carIdx: 5, carNumber: null, group: 9, groupName: null, camera: null }, CAM_CARS)).toBe('— · —');
    expect(nowShowing(null, CAM_CARS)).toBe('—');
  });
});

describe('outcomeLine', () => {
  const result = (outcome: CameraActionResult['outcome'], reason: string | null = null) => ({
    kind: 'result' as const,
    result: { id: 'x', targetClientId: 'rig', outcome, reason, carNumber: '12', group: 9, camera: 0, at: 1 },
  });
  const line = (r: Parameters<typeof outcomeLine>[0]) => outcomeLine(r, 'Racing PC', CAM_CARS, GROUPS);

  it('confirms an applied switch in lime', () => {
    expect(line(result('applied'))).toEqual({ text: 'Applied · #12 Hansen · TV1', tone: 'good' });
  });

  it.each([
    [result('rejected', 'unknown car'), 'Refused: unknown car'],
    [result('rejected'), 'Refused'],
    [result('disabled'), 'Camera control is off on Racing PC'],
    [result('driving'), 'Driver is in the car'],
    [result('unsupported'), "Racing PC can't switch cameras"],
    [result('not_connected'), 'Racing PC is not connected'],
    [result('not_delivered'), "Racing PC didn't receive it"],
    [result('timeout'), 'No answer from Racing PC'],
    [result('invalid', 'group out of range'), 'Invalid request: group out of range'],
    [result('error', 'access denied'), 'Error: access denied'],
    [{ kind: 'no_reply' as const }, 'No reply from the server'],
    [{ kind: 'not_connected' as const }, 'Not connected to the server'],
  ])('words a failure in red: %#', (r, text) => {
    expect(line(r)).toEqual({ text, tone: 'bad' });
  });
});

describe('isStreamUrl', () => {
  it.each(['https://player.twitch.tv/?channel=me&parent=hub.lan', 'http://192.168.1.20:8889/race'])('accepts %s', (url) => {
    expect(isStreamUrl(url)).toBe(true);
  });

  it.each(['', 'not a url', 'rtmp://hub/live', 'javascript:alert(1)', 'file:///etc/passwd'])('refuses %j', (url) => {
    expect(isStreamUrl(url)).toBe(false);
  });
});

describe('camera prefs', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
  };

  it('reads the defaults from empty storage', () => {
    expect(readCameraPrefs(memory())).toEqual({ streamUrl: null, recentGroups: [], clientId: null });
  });

  it('reads back what was written', () => {
    const storage = memory();
    writeCameraPref('streamUrl', 'https://hub.lan/race', storage);
    writeCameraPref('recentGroups', [14, 9], storage);
    writeCameraPref('clientId', 'rig', storage);
    expect(readCameraPrefs(storage)).toEqual({ streamUrl: 'https://hub.lan/race', recentGroups: [14, 9], clientId: 'rig' });
  });

  it('removes the stream URL when written as null', () => {
    const storage = memory();
    writeCameraPref('streamUrl', 'https://hub.lan/race', storage);
    writeCameraPref('streamUrl', null, storage);
    expect(readCameraPrefs(storage).streamUrl).toBeNull();
  });

  it('ignores a stored stream URL that is not http or https, and recent groups that are not numbers', () => {
    const storage = memory();
    storage.setItem('iengineer.camera.stream-url', 'javascript:alert(1)');
    storage.setItem('iengineer.camera.recent-groups', '[9,"x",null,14]');
    expect(readCameraPrefs(storage)).toMatchObject({ streamUrl: null, recentGroups: [9, 14] });
  });

  it('falls back to the defaults when storage throws or is missing', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readCameraPrefs(broken)).toEqual({ streamUrl: null, recentGroups: [], clientId: null });
    expect(() => writeCameraPref('clientId', 'rig', broken)).not.toThrow();
    expect(readCameraPrefs(null)).toEqual({ streamUrl: null, recentGroups: [], clientId: null });
  });
});
