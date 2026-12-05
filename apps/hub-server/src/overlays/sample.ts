import {
  OVERLAY_SCHEMA_VERSION,
  type DriverView,
  type OverlayContext,
} from '@iracing-engineer/types';

const NAMES = [
  ['Jane Driver', 'Driver, J', 'Wrong Side Up'],
  ['Alex Rivera', 'Rivera, A', 'Rivera Racing'],
  ['Sam Okafor', 'Okafor, S', 'Okafor Motorsport'],
  ['Mia Lindqvist', 'Lindqvist, M', 'Nordic Speed'],
  ['Kenji Sato', 'Sato, K', 'Team Sato'],
  ['Lucas Moreau', 'Moreau, L', 'Moreau GT'],
] as const;

/**
 * Deterministic, fully populated sample data for previews when no session is
 * running. Values drift with `tick` (one step per second) so previews animate.
 * Every catalogue field is non-null here; a test enforces that.
 */
export function sampleContext(tick: number, now = Date.now()): OverlayContext {
  const wobble = (base: number, amp: number, phase = 0) =>
    Math.round((base + amp * Math.sin(tick / 3 + phase)) * 1000) / 1000;
  const lap = 14 + Math.floor(tick / 90);

  const standings: DriverView[] = NAMES.map(([name, abbrev, team], i) => {
    const gapToLeader = i === 0 ? 0 : wobble(i * 1.4, 0.3, i);
    return {
      carIdx: i + 1,
      name,
      abbrevName: abbrev,
      carNumber: i === 0 ? '7' : String(10 + i * 7),
      carName: i % 2 ? 'BMW M4 GT3' : 'Porsche 911 GT3 R',
      className: 'GT3',
      teamName: team,
      iRating: 4200 - i * 410,
      license: `${i < 3 ? 'A' : 'B'} ${(4.5 - i * 0.37).toFixed(2)}`,
      safetyRating: Math.round((4.5 - i * 0.37) * 100) / 100,
      position: i + 1,
      classPosition: i + 1,
      lapsCompleted: lap,
      lastLapTime: wobble(92.1 + i * 0.15, 0.25, i),
      bestLapTime: 91.6 + i * 0.12,
      gapToLeader,
      interval: 0,
      onPitRoad: i === 4 && tick % 20 < 5,
      pitStops: i === 4 ? 1 : 0,
      isPlayer: i === 1,
      isOnCamera: i === tick % NAMES.length,
    };
  });
  for (let i = 1; i < standings.length; i++) {
    standings[i].interval =
      Math.round(Math.max(0, standings[i].gapToLeader! - standings[i - 1].gapToLeader!) * 1000) /
      1000;
  }
  const player = standings[1];
  const camera = standings.find((d) => d.isOnCamera)!;

  return {
    meta: {
      schemaVersion: OVERLAY_SCHEMA_VERSION,
      dataVersion: tick,
      generatedAt: now,
      sessionActive: true,
      stale: false,
      ageMs: 16,
    },
    session: {
      trackName: 'Sebring International Raceway',
      trackConfig: 'International',
      sessionType: 'Race',
      lapsRemaining: Math.max(0, 30 - lap),
      timeRemaining: Math.max(0, 2700 - tick),
      fieldSize: standings.length,
    },
    player,
    camera: { driver: camera, groupName: 'TV1' },
    standings,
    battles: [{ ahead: standings[0], behind: standings[1], gap: standings[1].interval }],
    telemetry: {
      speedKph: wobble(185, 45),
      speedMph: wobble(115, 28),
      gear: 3 + (tick % 4),
      rpm: wobble(7200, 900),
      throttlePct: tick % 6 === 0 ? 0 : 100,
      brakePct: tick % 6 === 0 ? 85 : 0,
    },
    laps: { last: player.lastLapTime, best: player.bestLapTime, average: 92.2, trendPerLap: -0.04 },
    fuel: {
      level: Math.max(0, 42 - tick * 0.04),
      pct: Math.max(0, (42 - tick * 0.04) / 0.6),
      perLap: 2.21,
      lapsOfFuel: Math.max(0, (42 - tick * 0.04) / 2.21),
    },
  };
}
