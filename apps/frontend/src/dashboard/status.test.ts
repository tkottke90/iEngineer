import type { DashboardDTO } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { samples } from './samples';
import type { DashboardSnapshot } from '@/models/live-state.model';
import { NotBoundError, UnauthorizedError } from '@/services/api';
import {
  connectionState,
  dashboardStatuses,
  liveState,
  statusSummary,
  viewedCarLabel,
  type TagState,
} from './status';

type Overrides = {
  connection?: Partial<DashboardDTO['connection']>;
  telemetry?: Partial<DashboardDTO['telemetry']>;
};

function dto({ connection, telemetry }: Overrides = {}): DashboardDTO {
  const base = samples.live;
  return {
    ...base,
    connection: { ...base.connection, ...connection },
    telemetry: { ...base.telemetry, ...telemetry },
  };
}

function stateOf(d: DashboardDTO, key: string): TagState | undefined {
  return dashboardStatuses(d).find((s) => s.key === key)?.state;
}

describe('liveState', () => {
  it('is on while frames arrive and are fresh', () => {
    expect(liveState(dto({ telemetry: { liveAgeMs: 200, stale: false } }))).toBe('on');
  });

  it('is alert when the live data is stale', () => {
    expect(liveState(dto({ telemetry: { liveAgeMs: 14_000, stale: true } }))).toBe('alert');
  });

  it('is off before the first frame', () => {
    expect(liveState(dto({ telemetry: { liveAgeMs: null, stale: false } }))).toBe('off');
  });
});

describe('dashboardStatuses', () => {
  it('lists the five tags in order', () => {
    expect(dashboardStatuses(samples.live).map((s) => s.label)).toEqual([
      'Live',
      'Redis',
      'iRacing',
      'Client',
      'Rec',
    ]);
  });

  it('marks Redis on when connected and alert when not', () => {
    expect(stateOf(dto({ connection: { redis: true } }), 'redis')).toBe('on');
    expect(stateOf(dto({ connection: { redis: false } }), 'redis')).toBe('alert');
  });

  it('marks iRacing on only when connected', () => {
    expect(stateOf(dto({ connection: { iracing: true } }), 'iracing')).toBe('on');
    expect(stateOf(dto({ connection: { iracing: false } }), 'iracing')).toBe('off');
    expect(stateOf(dto({ connection: { iracing: null } }), 'iracing')).toBe('off');
  });

  it('marks Client on when any client is present', () => {
    expect(stateOf(samples.live, 'client')).toBe('on');
    expect(stateOf(dto({ connection: { clients: [] } }), 'client')).toBe('off');
  });

  it('marks Rec from persistence health', () => {
    const persistence = { healthy: true, queued: 0, dropped: 0, lastError: null };
    expect(stateOf(dto({ connection: { persistence } }), 'rec')).toBe('on');
    expect(
      stateOf(
        dto({ connection: { persistence: { ...persistence, healthy: false, lastError: 'down' } } }),
        'rec',
      ),
    ).toBe('alert');
    expect(stateOf(dto({ connection: { persistence: null } }), 'rec')).toBe('off');
  });

  it('takes Live from liveState', () => {
    expect(stateOf(samples.stale, 'live')).toBe('alert');
  });
});

describe('statusSummary', () => {
  it('is on when every tag is on', () => {
    expect(statusSummary(dashboardStatuses(samples.live))).toEqual({ text: '5/5 OK', state: 'on' });
  });

  it('is off when a tag is off and none alert', () => {
    const summary = statusSummary(dashboardStatuses(dto({ connection: { clients: [] } })));
    expect(summary).toEqual({ text: '4/5 OK', state: 'off' });
  });

  it('is alert when any tag alerts', () => {
    expect(statusSummary(dashboardStatuses(samples.stale))).toEqual({
      text: '4/5 OK',
      state: 'alert',
    });
  });

  it('counts only Redis when no racing client is connected', () => {
    expect(statusSummary(dashboardStatuses(samples.none)).text).toBe('1/5 OK');
  });
});

describe('connectionState', () => {
  const base: DashboardSnapshot = {
    data: samples.live,
    status: 'ready',
    error: null,
    receivedAt: 0,
  };

  it('is null while the snapshot is fresh', () => {
    expect(connectionState(base)).toBeNull();
  });

  it('is connecting before the first answer', () => {
    expect(connectionState({ ...base, data: null, status: 'loading' })).toEqual({
      state: 'off',
      label: 'Connecting',
    });
  });

  it('is offline when the server cannot be reached', () => {
    expect(connectionState({ ...base, status: 'error', error: new Error('offline') })).toEqual({
      state: 'alert',
      label: 'Offline',
    });
  });

  it('says there is no session for a user not bound to the live one', () => {
    expect(connectionState({ ...base, status: 'error', error: new NotBoundError() })).toEqual({
      state: 'off',
      label: 'No session',
    });
  });

  it('is signed out on a 401', () => {
    expect(connectionState({ ...base, status: 'error', error: new UnauthorizedError() })).toEqual({
      state: 'alert',
      label: 'Signed out',
    });
  });
});

describe('viewedCarLabel', () => {
  const dto: DashboardDTO = {
    ...samples.live,
    session: { ...samples.live.session!, playerCarIdx: 7 },
    camera: {
      ...samples.live.camera,
      cars: [{ carIdx: 12, carNumber: '12', driverName: 'Hansen', position: 1, isPlayer: false }],
    },
  };
  const scope = (carIdx: number | null) => ({
    sessionKey: dto.session!.key,
    carIdx,
    isAdmin: false,
  });

  it('names another car by its number', () => {
    expect(viewedCarLabel(scope(12), dto)).toBe('Car #12');
  });

  it('falls back to the car index when the car has no entry', () => {
    expect(viewedCarLabel(scope(40), dto)).toBe('Car 40');
  });

  it('says nothing for the player car', () => {
    expect(viewedCarLabel(scope(7), dto)).toBe(null);
  });

  it('says nothing for the field view', () => {
    expect(viewedCarLabel(scope(null), dto)).toBe(null);
  });

  it('says nothing while parked or before a snapshot', () => {
    expect(viewedCarLabel(null, dto)).toBe(null);
    expect(viewedCarLabel(scope(12), null)).toBe(null);
  });
});
