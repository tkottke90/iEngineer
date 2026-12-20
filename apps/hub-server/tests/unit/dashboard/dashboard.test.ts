import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { RaceState } from '@iracing-engineer/types';
import {
  buildDashboard,
  STALE_AFTER_MS,
  type DashboardInputs,
} from '../../../src/dashboard/build-dto.js';
import { fmtAge, fmtLapTime, fmtTrend, outcomeTone } from '../../../src/dashboard/format.js';
import { createDashboardNotifier } from '../../../src/realtime/channels.js';
import { liveFrame, sessionFrame } from '../analysis/sim.js';

const race = (o: Partial<RaceState> = {}): RaceState =>
  ({
    session: null,
    field: {},
    hero: null,
    signals: { pitWindowOpen: false, activeBattles: [] },
    ...o,
  }) as never;

function inputs(o: Partial<DashboardInputs> = {}): DashboardInputs {
  return {
    now: 10_000,
    telemetry: {
      clients: new Map(),
      iracingConnected: true,
      connectionChangedAt: 0,
      sessionKey: '77:0',
      sessionInfo: {
        active: true,
        ts: 1,
        track_name: 'Okayama',
        player_car_name: 'MX-5',
        player_car_idx: 1,
        session_type: 'Race',
        wall_clock_time: '',
        drivers: [
          {
            car_idx: 0,
            user_name: 'Pace',
            car_number: '0',
            team_name: '',
            car_class_id: 0,
            car_class_short_name: '',
            car_screen_name: '',
            is_spectator: false,
            is_pace_car: true,
          },
          {
            car_idx: 1,
            user_name: 'Jane',
            car_number: '007',
            team_name: '',
            car_class_id: 1,
            car_class_short_name: '',
            car_screen_name: '',
            is_spectator: false,
            is_pace_car: false,
          },
          {
            car_idx: 2,
            user_name: 'Rival',
            car_number: '12',
            team_name: '',
            car_class_id: 1,
            car_class_short_name: '',
            car_screen_name: '',
            is_spectator: false,
            is_pace_car: false,
          },
        ],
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
    presences: [
      {
        v: 1,
        clientId: 'c',
        platform: 'windows',
        cameraSupported: true,
        cameraEnabled: true,
        inCar: false,
        iracingConnected: true,
        ts: 1,
      },
    ],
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

describe('buildDashboard', () => {
  it('maps session, telemetry with ages, and the current camera', () => {
    const base = inputs();
    // What each client's iRacing shows comes from that client's own frames.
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
    const d = buildDashboard({ ...base, telemetry: { ...base.telemetry, clients } });
    expect(d.session).to.include({
      key: '77:0',
      trackName: 'Okayama',
      driverName: 'Jane',
      lapsRemaining: 10,
    });
    expect(d.telemetry).to.include({
      liveAgeMs: 100,
      sessionAgeMs: 200,
      stale: false,
      fuelLevel: 20,
      lap: 4,
    });
    expect(d.telemetry.speedKph).to.be.closeTo(180, 0.01);
    expect(d.camera.available).to.equal(true);
    expect(d.camera.clients[0].current).to.deep.equal({
      carIdx: 2,
      carNumber: '12',
      group: 9,
      groupName: 'TV1',
      camera: 1,
    });
    // Pace car excluded; ordered by position.
    expect(d.camera.cars.map((c) => c.carNumber)).to.deep.equal(['12', '007']);
    expect(d.camera.cars.find((c) => c.isPlayer)?.carNumber).to.equal('007');
  });

  it('marks stale data and explains why camera control is unavailable', () => {
    const base = inputs();
    const stale = buildDashboard({
      ...base,
      now: base.telemetry.liveReceivedAt! + STALE_AFTER_MS + 1,
    });
    expect(stale.telemetry.stale).to.equal(true);
    expect(buildDashboard(inputs({ presences: [] })).camera).to.include({
      available: false,
      reason: 'No racing client connected',
    });
    const only = base.presences[0];
    expect(
      buildDashboard(
        inputs({ presences: [{ ...only, cameraSupported: false, platform: 'macos' }] }),
      ).camera.reason,
    ).to.contain('Windows only');
    expect(
      buildDashboard(inputs({ presences: [{ ...only, cameraEnabled: false }] })).camera.reason,
    ).to.equal('Camera control is turned off on this client');
    expect(buildDashboard(inputs({ redisReady: false })).camera.reason).to.equal(
      'Hub is not connected to Redis',
    );
  });

  it('renders an empty state before any session', () => {
    const base = inputs();
    const d = buildDashboard({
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
    expect(d.session).to.equal(null);
    expect(d.telemetry.stale).to.equal(true);
    expect(d.camera.available).to.equal(false);
    expect(d.camera.clients[0].current).to.equal(null);
  });
});

describe('dashboard notifier', () => {
  it('coalesces telemetry bursts but pushes boundary changes immediately', async () => {
    let fired = 0;
    const n = createDashboardNotifier(() => fired++, { minIntervalMs: 50, heartbeatMs: 10_000 });
    for (let i = 0; i < 20; i++) n.notify('live');
    expect(fired).to.equal(0);
    await new Promise((r) => setTimeout(r, 80));
    expect(fired).to.equal(1);
    n.notify('lap');
    expect(fired).to.equal(2);
    n.stop();
  });
});

describe('format helpers', () => {
  it('formats lap times, trends and ages', () => {
    expect(fmtLapTime(92.345)).to.equal('1:32.345');
    expect(fmtLapTime(59.9)).to.equal('0:59.900');
    expect(fmtLapTime(3725)).to.equal('1:02:05');
    expect(fmtLapTime(null)).to.equal('—');
    expect(fmtTrend(-0.123)).to.equal('−0.12 s/lap');
    expect(fmtTrend(0.001)).to.equal('steady');
    expect(fmtAge(500)).to.equal('live');
    expect(fmtAge(5_000)).to.equal('5 s ago');
    expect(outcomeTone('applied')).to.equal('ok');
    expect(outcomeTone('timeout')).to.equal('bad');
  });
});
