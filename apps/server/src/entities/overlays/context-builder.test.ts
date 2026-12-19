// Ported from apps/hub-server/tests/unit/overlays/context.test.ts.
import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import {
  OVERLAY_FIELDS,
  type RaceState,
  type SessionDriver,
  type StrategySnapshot,
} from '@iracing-engineer/types';
import { buildOverlayContext, type OverlayInputs } from './context-builder.js';
import { sampleContext } from './sample.js';
import { OverlayDataFeed, readSample } from './data-feed.js';
import type { OverlayTelemetry } from './context-builder.js';
import { liveFrame, sessionFrame } from '../../../test/helpers/strategy-sim.js';

/** Every path in a value: containers and leaves; arrays as `path[]` (first item). */
function pathsOf(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value)) {
    const p = `${prefix}[]`;
    return value.length ? pathsOf(value[0], p) : [];
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => {
      const p = prefix ? `${prefix}.${k}` : k;
      return [p, ...pathsOf(v, p)];
    });
  }
  return [];
}

const driver = (o: Partial<SessionDriver> & { car_idx: number }): SessionDriver => ({
  user_name: `Driver ${o.car_idx}`,
  car_number: String(o.car_idx),
  team_name: '',
  car_class_id: 1,
  car_class_short_name: 'GT3',
  car_screen_name: 'Car',
  is_spectator: false,
  is_pace_car: false,
  ...o,
});

/** The hub's fixtures hold the whole telemetry store; the context reads only part of it. */
type TelemetryFixture = OverlayTelemetry & Record<string, unknown>;

function fullInputs(): OverlayInputs {
  const telemetry: TelemetryFixture = {
    iracingConnected: true,
    connectionChangedAt: 0,
    sessionKey: '77:0',
    sessionInfo: {
      active: true,
      ts: 1,
      client_id: 'c',
      track_name: 'sebring international',
      track_display_name: 'Sebring International Raceway',
      track_config_name: 'International',
      player_car_name: 'GT3',
      player_car_idx: 2,
      session_type: 'Race',
      wall_clock_time: '',
      drivers: [
        driver({ car_idx: 0, user_name: 'Pace Car', is_pace_car: true }),
        driver({
          car_idx: 1,
          user_name: 'Leader',
          irating: 4000,
          license_string: 'A 4.50',
          license_sub_level: 450,
          abbrev_name: 'Leader, A',
          team_name: 'Team L',
        }),
        driver({
          car_idx: 2,
          user_name: 'Jane',
          car_number: '007',
          irating: 2350,
          license_string: 'A 3.41',
          license_sub_level: 341,
          abbrev_name: 'Jane, D',
          team_name: 'WSU',
        }),
        driver({
          car_idx: 3,
          user_name: 'Back',
          irating: 1500,
          license_string: 'C 2.10',
          license_sub_level: 210,
          abbrev_name: 'Back, B',
          team_name: 'Team B',
        }),
        driver({ car_idx: 4, user_name: 'No Position' }),
      ],
      camera_groups: [{ group_num: 9, group_name: 'TV1' }],
    },
    live: liveFrame({
      ts: 9_900,
      speed: 50,
      gear: 4,
      rpm: 7000,
      throttle: 1,
      brake: 0,
      camCarIdx: 3,
      camGroupNumber: 9,
    }),
    liveReceivedAt: 9_900,
    session: sessionFrame({
      ts: 9_800,
      fuelLevel: 30,
      fuelLevelPct: 0.5,
      sessionLapsRemain: 12,
      sessionTimeRemain: 900,
    }),
    sessionReceivedAt: 9_800,
  };
  const car = (o: Record<string, unknown>) => o as never;
  const race = {
    session: null,
    field: {
      1: car({
        position: 1,
        classPosition: 1,
        lapCompleted: 10,
        lastLapTime: 91.5,
        bestLapTime: 91.2,
        gapToLeader: 0,
        onPitRoad: false,
        pitStops: 1,
      }),
      2: car({
        position: 2,
        classPosition: 2,
        lapCompleted: 10,
        lastLapTime: 91.9,
        bestLapTime: 91.4,
        gapToLeader: 1.5,
        onPitRoad: false,
        pitStops: 1,
      }),
      3: car({
        position: 3,
        classPosition: 3,
        lapCompleted: 10,
        lastLapTime: 92.4,
        bestLapTime: 92.0,
        gapToLeader: 4.0,
        onPitRoad: true,
        pitStops: 2,
      }),
      4: car({
        position: 0,
        classPosition: 0,
        lapCompleted: -1,
        lastLapTime: -1,
        bestLapTime: -1,
        gapToLeader: 0,
        onPitRoad: false,
        pitStops: 0,
      }),
    },
    hero: null,
    signals: { pitWindowOpen: false, activeBattles: [{ leadCarIdx: 1, trailCarIdx: 2 }], gaps: [] },
  } as unknown as RaceState;
  const strategy = {
    lapStats: { last: 91.9, best: 91.4, average: 91.7, trendPerLap: -0.02, validCount: 5 },
    fuel: { perLapAverage: 2.1, lapsOfFuel: 14.3 },
  } as unknown as StrategySnapshot;
  return { now: 10_000, dataVersion: 7, telemetry, race, strategy };
}

const catalogue = OVERLAY_FIELDS.map((f) => f.path).sort();

describe('overlay field catalogue', () => {
  it(`has unique paths ${TestTypes.UNIT}`, () => {
    expect(new Set(catalogue).size).to.equal(catalogue.length);
  });

  it(`matches the sample context exactly, with every field populated ${TestTypes.UNIT}`, () => {
    const sample = sampleContext(42, 1_000);
    expect(pathsOf(sample).sort()).to.deep.equal(catalogue);
    for (const p of pathsOf(sample)) {
      const value = p.split('.').reduce<unknown>((o, k) => {
        const key = k.replace('[]', '');
        const v = (o as Record<string, unknown>)?.[key];
        return k.endsWith('[]') ? (v as unknown[])[0] : v;
      }, sample);
      expect(value, p).to.not.equal(null);
    }
  });

  it(`matches the builder output for a full session ${TestTypes.UNIT}`, () => {
    expect(pathsOf(buildOverlayContext(fullInputs())).sort()).to.deep.equal(catalogue);
  });
});

/** A racing car other than the player's (car 2) in `fullInputs`. */
const HERO_OTHER = 4;

describe('buildOverlayContext', () => {
  it(`maps drivers, ratings and session context ${TestTypes.UNIT}`, () => {
    const ctx = buildOverlayContext(fullInputs());
    expect(ctx.meta).to.include({
      schemaVersion: 2,
      dataVersion: 7,
      sessionActive: true,
      stale: false,
      ageMs: 100,
    });
    expect(ctx.session).to.deep.equal({
      trackName: 'Sebring International Raceway',
      trackConfig: 'International',
      sessionType: 'Race',
      lapsRemaining: 12,
      timeRemaining: 900,
      fieldSize: 4,
    });
    expect(ctx.player).to.include({
      name: 'Jane',
      carNumber: '007',
      iRating: 2350,
      license: 'A 3.41',
      safetyRating: 3.41,
      position: 2,
      isPlayer: true,
      isOnCamera: false,
      teamName: 'WSU',
    });
    expect(ctx.camera.driver?.name).to.equal('Back');
    expect(ctx.camera.groupName).to.equal('TV1');
  });

  it(`should show the session's player car with its car data when no hero is given ${TestTypes.UNIT}`, () => {
    const ctx = buildOverlayContext(fullInputs());

    expect(ctx.player?.carIdx).to.equal(2);
    expect(ctx.telemetry).to.not.equal(null);
    expect(ctx.fuel).to.not.equal(null);
  });

  it(`should keep the car data when the hero is the player car ${TestTypes.UNIT}`, () => {
    const ctx = buildOverlayContext({ ...fullInputs(), heroIdx: 2 });

    expect(ctx.player?.carIdx).to.equal(2);
    expect(ctx.telemetry).to.not.equal(null);
  });

  it(`should show another car as the player, without car data ${TestTypes.UNIT}`, () => {
    const ctx = buildOverlayContext({ ...fullInputs(), heroIdx: HERO_OTHER });

    expect(ctx.player?.carIdx).to.equal(HERO_OTHER);
    expect(ctx).to.include({ telemetry: null, laps: null, fuel: null });
    expect(ctx.standings.find((d) => d.carIdx === HERO_OTHER)?.isPlayer).to.equal(true);
  });

  it(`should show no player for a view without a car ${TestTypes.UNIT}`, () => {
    const ctx = buildOverlayContext({ ...fullInputs(), heroIdx: null });

    expect(ctx).to.include({ player: null, telemetry: null, laps: null, fuel: null });
  });

  it(`orders standings, excludes the pace car and derives intervals ${TestTypes.UNIT}`, () => {
    const ctx = buildOverlayContext(fullInputs());
    expect(ctx.standings.map((d) => d.name)).to.deep.equal([
      'Leader',
      'Jane',
      'Back',
      'No Position',
    ]);
    expect(ctx.standings.map((d) => d.interval)).to.deep.equal([null, 1.5, 2.5, null]);
    expect(ctx.standings[2]).to.include({ onPitRoad: true, pitStops: 2 });
  });

  it(`turns SDK sentinels into null ${TestTypes.UNIT}`, () => {
    const np = buildOverlayContext(fullInputs()).standings[3];
    expect(np).to.include({
      position: null,
      classPosition: null,
      lapsCompleted: null,
      lastLapTime: null,
      bestLapTime: null,
      gapToLeader: null,
      iRating: null,
      license: null,
      safetyRating: null,
      abbrevName: null,
      teamName: null,
    });
  });

  it(`builds battles with the gap between the two cars ${TestTypes.UNIT}`, () => {
    const [b] = buildOverlayContext(fullInputs()).battles;
    expect(b.ahead.name).to.equal('Leader');
    expect(b.behind.name).to.equal('Jane');
    expect(b.gap).to.equal(1.5);
  });

  it(`converts player telemetry units ${TestTypes.UNIT}`, () => {
    const t = buildOverlayContext(fullInputs()).telemetry!;
    expect(t.speedKph).to.be.closeTo(180, 0.01);
    expect(t.speedMph).to.be.closeTo(111.85, 0.01);
    expect(t).to.include({ gear: 4, rpm: 7000, throttlePct: 100, brakePct: 0 });
    expect(buildOverlayContext(fullInputs()).fuel).to.deep.equal({
      level: 30,
      pct: 50,
      perLap: 2.1,
      lapsOfFuel: 14.3,
    });
  });

  it(`is safe with no session at all ${TestTypes.UNIT}`, () => {
    const base = fullInputs();
    const ctx = buildOverlayContext({
      ...base,
      strategy: null,
      telemetry: {
        ...base.telemetry,
        sessionKey: null,
        sessionInfo: null,
        live: null,
        liveReceivedAt: null,
        session: null,
        sessionReceivedAt: null,
      } as TelemetryFixture,
      race: {
        ...base.race,
        field: {},
        signals: { pitWindowOpen: false, activeBattles: [], gaps: [] },
      },
    });
    expect(ctx.meta).to.include({ sessionActive: false, stale: true, ageMs: null });
    expect(ctx.player).to.equal(null);
    expect(ctx.camera).to.deep.equal({ driver: null, groupName: null });
    expect(ctx.standings).to.deep.equal([]);
    expect([ctx.telemetry, ctx.laps, ctx.fuel]).to.deep.equal([null, null, null]);
    expect(ctx.session.fieldSize).to.equal(0);
  });
});

describe('overlay data feed', () => {
  it(`builds once per version and answers unchanged cursors with no body ${TestTypes.UNIT}`, () => {
    let builds = 0;
    const feed = new OverlayDataFeed(() => {
      builds++;
      const { telemetry, race, strategy } = fullInputs();
      return { telemetry, race, strategy };
    });
    const first = feed.read(null);
    expect(JSON.parse(first.body!).dataVersion).to.equal(first.dataVersion);
    feed.read(null);
    expect(builds).to.equal(1);
    expect(feed.read(first.dataVersion).body).to.equal(null);
    feed.bump();
    const next = feed.read(first.dataVersion);
    expect(next.dataVersion).to.equal(first.dataVersion + 1);
    expect(JSON.parse(next.body!).data.player.name).to.equal('Jane');
    expect(builds).to.equal(2);
  });

  it(`sample feed advances every second ${TestTypes.UNIT}`, () => {
    const a = readSample(null, 5_000);
    expect(readSample(a.dataVersion, 5_500).body).to.equal(null);
    const b = readSample(a.dataVersion, 6_000);
    expect(b.dataVersion).to.equal(a.dataVersion + 1);
    expect(JSON.parse(b.body!).data.meta.dataVersion).to.equal(b.dataVersion);
  });
});
