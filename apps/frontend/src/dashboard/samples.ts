import type { DashboardDTO } from '@iracing-engineer/types';

// Stand-ins for the server's dashboard feed until it is wired in. Pick one with ?sample=live|stale|none.

const generatedAt = Date.UTC(2026, 11, 14, 18, 0, 0);

const live: DashboardDTO = {
  generatedAt,
  connection: {
    redis: true,
    iracing: true,
    clients: [
      {
        v: 1,
        clientId: 'rig-windows',
        platform: 'windows',
        cameraSupported: true,
        cameraEnabled: true,
        inCar: true,
        iracingConnected: true,
        ts: generatedAt - 400,
      },
    ],
    persistence: { healthy: true, queued: 0, dropped: 0, lastError: null },
  },
  session: {
    key: 'sample-session',
    trackName: 'Circuit de Spa-Francorchamps',
    sessionType: 'Race',
    carName: 'Porsche 911 GT3 R (992)',
    driverName: 'Sample Driver',
    playerCarIdx: 7,
    phase: 'Racing',
    lapsRemaining: 18,
    timeRemaining: null,
  },
  telemetry: {
    liveAgeMs: 180,
    sessionAgeMs: 60,
    stale: false,
    speedKph: 241.6,
    gear: 5,
    rpm: 8120,
    throttle: 1,
    brake: 0,
    lap: 12,
    lapDistPct: 0.43,
    onPitRoad: false,
    fuelLevel: 42.1,
    fuelPct: 0.58,
    position: 3,
    classPosition: 3,
    incidents: 2,
    lapDeltaToBest: 0.312,
  },
  strategy: null,
  camera: {
    available: false,
    reason: 'sample data',
    groups: [],
    cars: [],
    clients: [],
    lastCommand: null,
  },
};

const stale: DashboardDTO = {
  ...live,
  telemetry: { ...live.telemetry, liveAgeMs: 14_000, sessionAgeMs: 14_000, stale: true },
};

const none: DashboardDTO = {
  ...live,
  connection: { redis: true, iracing: null, clients: [], persistence: null },
  session: null,
  telemetry: {
    liveAgeMs: null,
    sessionAgeMs: null,
    stale: false,
    speedKph: null,
    gear: null,
    rpm: null,
    throttle: null,
    brake: null,
    lap: null,
    lapDistPct: null,
    onPitRoad: null,
    fuelLevel: null,
    fuelPct: null,
    position: null,
    classPosition: null,
    incidents: null,
    lapDeltaToBest: null,
  },
};

export type SampleName = 'live' | 'stale' | 'none';

export const samples: Record<SampleName, DashboardDTO> = { live, stale, none };

export function isSampleName(value: string | undefined): value is SampleName {
  return value !== undefined && Object.hasOwn(samples, value);
}
