// Ported from apps/hub-server/tests/unit/dashboard/dashboard.test.ts (the buildDashboard cases), split one scenario
// per test, with "Server" in the reasons.
import { expect } from 'chai';
import type { ClientPresence, RaceState } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { liveFrame, sessionFrame } from '../../test/helpers/strategy-sim.js';
import { LIVE_STALE_MS } from '../entities/telemetry-store.js';
import { buildDashboard, type DashboardInputs } from './dashboard.utils.js';

const race = (o: Partial<RaceState> = {}): RaceState =>
  ({
    session: null,
    field: {},
    hero: null,
    signals: { pitWindowOpen: false, activeBattles: [], gaps: [] },
    ...o,
  }) as never;

const driver = (car_idx: number, user_name: string, car_number: string, is_pace_car = false) => ({
  car_idx,
  user_name,
  car_number,
  team_name: '',
  car_class_id: 1,
  car_class_short_name: '',
  car_screen_name: '',
  is_spectator: false,
  is_pace_car,
});

const PRESENCE: ClientPresence = {
  v: 1,
  clientId: 'c',
  platform: 'windows',
  cameraSupported: true,
  cameraEnabled: true,
  inCar: false,
  iracingConnected: true,
  ts: 1,
};

function inputs(o: Partial<DashboardInputs> = {}): DashboardInputs {
  return {
    now: 10_000,
    clients: new Map(),
    telemetry: {
      iracingConnected: true,
      sessionKey: '77:0',
      sessionInfo: {
        active: true,
        ts: 1,
        client_id: 'c',
        track_name: 'Okayama',
        player_car_name: 'MX-5',
        player_car_idx: 1,
        session_type: 'Race',
        wall_clock_time: '',
        drivers: [driver(0, 'Pace', '0', true), driver(1, 'Jane', '007'), driver(2, 'Rival', '12')],
        camera_groups: [{ group_num: 9, group_name: 'TV1' }],
      },
      live: liveFrame({
        ts: 9_900,
        speed: 50,
        camCarIdx: 2,
        camGroupNumber: 9,
        camCameraNumber: 1,
        playerCarTowTime: null,
        lap: 4,
      }),
      liveReceivedAt: 9_900,
      session: sessionFrame({ ts: 9_800, fuelLevel: 20, sessionLapsRemain: 10 }),
      sessionReceivedAt: 9_800,
    },
    race: race({ field: { 1: { position: 2 } as never, 2: { position: 1 } as never } }),
    strategy: null,
    presences: [PRESENCE],
    lastCommand: null,
    redisReady: true,
    persistence: {
      queued: 0,
      queuedBoundary: 0,
      queuedSamples: 0,
      written: 5,
      dropped: 0,
      lastError: null,
      lastErrorAt: null,
      lastFlushAt: 1,
      healthy: true,
    },
    ...o,
  };
}

/** The inputs with client `c`'s own live frame set, as the per-client store holds it. */
function withClientFrame(base = inputs()): DashboardInputs {
  const clients = new Map([
    [
      'c',
      {
        live: base.telemetry.live,
        liveReceivedAt: base.telemetry.liveReceivedAt,
        session: null,
        sessionReceivedAt: null,
        sessionInfo: null,
        iracingConnected: true,
        lastSeen: 9_900,
      },
    ],
  ]);
  return { ...base, clients };
}

describe('buildDashboard', () => {
  it(`should map the session from the session event and frame ${TestTypes.UNIT}`, () => {
    expect(buildDashboard(inputs()).session).to.include({
      key: '77:0',
      trackName: 'Okayama',
      driverName: 'Jane',
      lapsRemaining: 10,
    });
  });

  it(`should report telemetry with its ages ${TestTypes.UNIT}`, () => {
    const d = buildDashboard(inputs());

    expect(d.telemetry).to.include({
      liveAgeMs: 100,
      sessionAgeMs: 200,
      stale: false,
      fuelLevel: 20,
      lap: 4,
    });
    expect(d.telemetry.speedKph).to.be.closeTo(180, 0.01);
  });

  it(`should report the camera each client's iRacing shows, from that client's own frames ${TestTypes.UNIT}`, () => {
    expect(buildDashboard(withClientFrame()).camera.clients[0].current).to.deep.equal({
      carIdx: 2,
      carNumber: '12',
      group: 9,
      groupName: 'TV1',
      camera: 1,
    });
  });

  it(`should list the cars by position without the pace car ${TestTypes.UNIT}`, () => {
    expect(buildDashboard(inputs()).camera.cars.map((c) => c.carNumber)).to.deep.equal([
      '12',
      '007',
    ]);
  });

  it(`should mark the player's car ${TestTypes.UNIT}`, () => {
    expect(buildDashboard(inputs()).camera.cars.find((c) => c.isPlayer)?.carNumber).to.equal('007');
  });

  it(`should offer camera control when a client can take commands ${TestTypes.UNIT}`, () => {
    expect(buildDashboard(inputs()).camera).to.include({ available: true, reason: null });
  });

  it(`should mark telemetry stale once live data is older than the stale threshold ${TestTypes.UNIT}`, () => {
    const base = inputs();

    const d = buildDashboard({ ...base, now: base.telemetry.liveReceivedAt! + LIVE_STALE_MS + 1 });

    expect(d.telemetry.stale).to.equal(true);
  });

  it(`should not mark telemetry stale at exactly the stale threshold ${TestTypes.UNIT}`, () => {
    const base = inputs();

    const d = buildDashboard({ ...base, now: base.telemetry.liveReceivedAt! + LIVE_STALE_MS });

    expect(d.telemetry.stale).to.equal(false);
  });

  describe('camera availability', () => {
    it(`should say the server is not connected to Redis ${TestTypes.UNIT}`, () => {
      expect(buildDashboard(inputs({ redisReady: false })).camera).to.include({
        available: false,
        reason: 'Server is not connected to Redis',
      });
    });

    it(`should say no racing client is connected ${TestTypes.UNIT}`, () => {
      expect(buildDashboard(inputs({ presences: [] })).camera).to.include({
        available: false,
        reason: 'No racing client connected',
      });
    });

    it(`should say camera control is Windows only on another platform ${TestTypes.UNIT}`, () => {
      const presences = [{ ...PRESENCE, cameraSupported: false, platform: 'macos' }];

      expect(buildDashboard(inputs({ presences })).camera.reason).to.contain('Windows only');
    });

    it(`should say camera control is turned off on the client ${TestTypes.UNIT}`, () => {
      const presences = [{ ...PRESENCE, cameraEnabled: false }];

      expect(buildDashboard(inputs({ presences })).camera.reason).to.equal(
        'Camera control is turned off on this client',
      );
    });

    it(`should say iRacing is not running on the racing PC ${TestTypes.UNIT}`, () => {
      const presences = [{ ...PRESENCE, iracingConnected: false }];

      expect(buildDashboard(inputs({ presences })).camera.reason).to.equal(
        'iRacing is not running on the racing PC',
      );
    });

    it(`should say no client can take commands when several are connected and none can ${TestTypes.UNIT}`, () => {
      const presences = [
        { ...PRESENCE, cameraEnabled: false },
        { ...PRESENCE, clientId: 'd', cameraEnabled: false },
      ];

      expect(buildDashboard(inputs({ presences })).camera.reason).to.equal(
        'No connected client can take camera commands',
      );
    });

    it(`should say the session reports no camera groups ${TestTypes.UNIT}`, () => {
      const base = inputs();
      const telemetry = {
        ...base.telemetry,
        sessionInfo: { ...base.telemetry.sessionInfo!, camera_groups: [] },
      };

      expect(buildDashboard({ ...base, telemetry }).camera.reason).to.equal(
        'Session reports no camera groups',
      );
    });
  });

  describe('before any session', () => {
    const empty = () => {
      const base = inputs();
      return buildDashboard({
        ...base,
        telemetry: {
          ...base.telemetry,
          sessionKey: null,
          sessionInfo: null,
          live: null,
          liveReceivedAt: null,
          session: null,
          sessionReceivedAt: null,
        },
      });
    };

    it(`should report no session ${TestTypes.UNIT}`, () => {
      expect(empty().session).to.equal(null);
    });

    it(`should mark telemetry stale ${TestTypes.UNIT}`, () => {
      expect(empty().telemetry.stale).to.equal(true);
    });

    it(`should say there is no active session ${TestTypes.UNIT}`, () => {
      expect(empty().camera).to.include({ available: false, reason: 'No active session' });
    });

    it(`should report no current camera for the client ${TestTypes.UNIT}`, () => {
      expect(empty().camera.clients[0].current).to.equal(null);
    });
  });

  it(`should carry the persistence health ${TestTypes.UNIT}`, () => {
    expect(buildDashboard(inputs()).connection.persistence).to.deep.equal({
      healthy: true,
      queued: 0,
      dropped: 0,
      lastError: null,
    });
  });
});
