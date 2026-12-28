#!/usr/bin/env node
/**
 * Simulate an iRacing session on Redis using the exact wire format of the
 * Tauri publisher (Docs/Specs/contracts/redis-streams.md):
 *   - iracing:events:connection / iracing:events:session  (`payload` JSON)
 *   - iracing:telemetry:live    (60 Hz, field-per-column SDK names)
 *   - iracing:telemetry:session (15 Hz, field-per-column SDK names)
 *
 * Usage:
 *   node scripts/simulate-session.js [options]
 *
 * Options (defaults in brackets):
 *   --laps N            laps to drive [the race distance with --race-laps, else 5];
 *                       a drive that reaches the race's last lap ends it
 *   --lap-time S        seconds per lap [90]
 *   --burn L            litres per green lap [2.5]
 *   --fuel L            starting fuel [40]
 *   --tank L            tank capacity reported in the session event [60]
 *   --pit-lap N         enter the pits at the end of lap N (0 = never) [0]
 *   --refuel-to L       fuel level after the stop [tank]
 *   --race-laps N       laps race of N laps (SessionLapsRemain) [30]; on its last
 *                       lap the white flag is out, after it the checkered flag
 *   --race-time S       timed race of S seconds instead of a laps race
 *   --start-lap N       the first lap driven is lap N [1]: continues a race already recorded (laps before N are
 *                       complete). Needs --race-time. The other lap options still count from the first lap driven
 *   --speed X           time compression; 10 = a 90 s lap takes 9 s [10]
 *   --cars N            cars in the field [6]
 *   --sub-session ID    SubSessionID (0 = offline) [random]
 *   --client-id ID      the publishing client, stamped on every entry [sim-client].
 *                       Run two with the same --sub-session to simulate a team.
 *   --player-car N      the player's car index (PlayerCarIdx) [0]. Two clients in
 *                       one --sub-session on different cars are rivals.
 *   --player-id N       the player's iRacing customer id (DriverUserID); every other
 *                       car's driver is 1000 + 100 × its index, so two clients agree
 *                       on the field [1000]
 *   --player-name NAME  the player's name in the session YAML [Sim Driver]
 *   --car-number N      the player's car number; a rival that would have it takes
 *                       10 + --cars instead [7]
 *   --teammate-id N     the car's other driver: the one a --driver-swap-lap hands the
 *                       car to, and the one in it until --in-car-from-lap [2000]
 *   --in-car-from-lap N the client's driver gets in the car at the start of lap N:
 *                       the lean stream before it, and the session YAML naming the
 *                       team-mate until then [0 = in from the start]
 *   --end               send an inactive session event at the end [false]
 *   --driver-swap-lap N after lap N the player's car is taken over by a second
 *                       driver (new name, iRating, license) [0 = never]. Pair it
 *                       with --pit-lap N so the swap happens in the pits.
 *   --yaml-lag-s S      the session YAML shows the new driver S seconds after the
 *                       pit exit instead of right after lap N [unset]
 *   --player-out-lap N  from lap N+1 the player is out of the car: no live frames
 *                       (the session stream goes on) [0 = never]
 *   --out-of-car-from-lap N  from lap N the client's driver is out of the car and a
 *                       teammate drives: the lean stream, with the field arrays but
 *                       no player fuel, lap, pit road, inputs or pit menu [0 = never]
 *   --incident-lap N    +2 incidents on lap N: the player's own while in the car,
 *                       the team's only while out of it [0 = never]
 *   --rival-pits        rival c (1..) pits at the end of lap 2+c
 *   --caution-lap N     full-course caution from the start of lap N [0 = never]:
 *                       waving as it comes out, one lap to green on its last lap,
 *                       then green again
 *   --caution-laps K    laps the caution lasts [2]
 *   --yellow-lap N      local yellow from 30% to 60% of lap N, waving for its
 *                       first part; green stays out [0 = never]
 *   --blue-lap N        blue flag for the player from 50% to 80% of lap N [0 = never]
 *   --repair-left S     seconds of required repairs in the pit menu (PitRepairLeft), held
 *                       for the whole drive [0]
 *   --opt-repair-left S seconds of optional repairs (PitOptRepairLeft) [0]
 *   --accident-lap N    --accident-pct into lap N the player's car crashes: +4 incidents, stopped off track,
 *                       towed to its pit stall, repaired, then on its way [0 = never]. The accident runs
 *                       at real time whatever --speed is (the server times incidents by the wall clock),
 *                       and the field drives on meanwhile. The sequence is what iRacing sent in the staged
 *                       runs (scripts/lib/accident-scenario.mjs, fixtures/crash-telemetry/): the tow wait
 *                       is spent in the stall, with PlayerCarTowTime counting down there; PitRepairLeft
 *                       counts after it, then PitOptRepairLeft; then the car leaves the stall
 *   --accident-kind K   tow (the car is towed to its stall), tow-no-repair (the same with nothing to repair) or
 *                       drive-in (the car drives to the pits, and the repair starts in the stall) [tow]
 *   --accident-pct P    how far into the lap the crash comes, 0 to 1 [0.5]
 *   --stopped-s S       seconds the car sits stopped off track after the crash (not drive-in) [5]
 *   --tow-s S           seconds of tow (PlayerCarTowTime counting down, the car in its stall) [20]
 *   --repair-s S        seconds of repair in the pit stall (PitRepairLeft counting down) [40]
 *   --opt-repair-s S    seconds of optional repair after it (PitOptRepairLeft, held at S until the repair
 *                       ends, then counting down) [0]
 *   --leave-car-at S    the driver leaves the car S seconds after the crash, for --leave-car-s seconds:
 *                       IsOnTrack goes false and a second later the lean stream starts (the fields the client
 *                       drops, scripts/lib/car-scope.mjs), the counters running on unseen [0 = never]
 *   --leave-car-s S     seconds out of the car [0]
 *   --skip-after-s S    S seconds into the repair, skip ahead in time [0 = never]: the repair jumps to --skip-left-s
 *                       left, and the server's clock is moved by the same time through --clock-url, so a long
 *                       repair can be shown mid-way without waiting for it. Only the e2e server accepts it
 *                       (apps/frontend/e2e/Environment/clock.mjs). The frame times (`_ts`) stay continuous: a jump
 *                       in them reads as a gap in the telemetry and resets the stop under way
 *   --skip-left-s S     repair seconds left after the skip [60]
 *   --clock-url URL     the e2e server's clock control [http://127.0.0.1:3198]
 *   --fixture FILE      replay a recording instead of driving one: a `rec:session -- --full` recording, or a
 *                       window cut from one with `scenario:report -- --fixture-out`
 *                       (Docs/Specs/crash-telemetry-capture.md). Every entry goes out as recorded, re-stamped
 *                       (`_ts`) from now with its original gaps. The drive options above are ignored; these
 *                       apply: --speed [1, not 10: a fixture plays in real time], --client-id (replaces the
 *                       recorded one), --sub-session (makes the replay a new session) and --end
 *
 *   --weekend           Practice, Qualify and Race (SessionNum 0 to 2) walking through SessionState, printing the chip
 *                       Race Control should show. No green or start flag is ever sent. The drive options above are
 *                       ignored; --cars, --sub-session, --client-id, --player-id and --end apply
 *   --state-s S         real seconds each --weekend state lasts [10]
 *
 * Every flag state: --race-laps 6 --caution-lap 2 --yellow-lap 4 --blue-lap 5
 */
import { readFileSync } from 'node:fs';
import Redis from 'ioredis';
import { accidentState, KINDS, repairStartS, INCIDENT_POINTS } from './lib/accident-scenario.mjs';
import { PLAYER_LIVE, PLAYER_SESSION } from './lib/car-scope.mjs';
import { planReplay } from './lib/fixture-replay.mjs';
import { WEEKEND } from './lib/weekend-scenario.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};
const has = (name) => args.includes(`--${name}`);

// Redis's default user is off (infra/redis/start.sh), so this signs in as the shared dev client user, with a racing
// PC's permissions. Set REDIS_URL to use another.
const REDIS_URL =
  process.env.REDIS_URL ?? 'redis://iracing-client:iracing-client-dev@localhost:6379';
const lapTime = Number(opt('lap-time', 90));
const burn = Number(opt('burn', 2.5));
const tank = Number(opt('tank', 60));
let fuel = Number(opt('fuel', 40));
const pitLap = Number(opt('pit-lap', 0));
const refuelTo = Number(opt('refuel-to', tank));
const raceLaps = Number(opt('race-laps', 30));
const raceTime = opt('race-time') ? Number(opt('race-time')) : null;
// A lap race given its length is driven to the flag unless --laps says otherwise.
const lapsAsked = Number(opt('laps', has('race-laps') && raceTime === null ? raceLaps : 5));
/** The drive reaches the end of a lap race: white flag on its last lap, checkered after it. */
const finish = raceTime === null && lapsAsked >= raceLaps;
const laps = finish ? raceLaps : lapsAsked;
const startLap = Number(opt('start-lap', 1));
// A lap race counts its laps remaining from lap 1, so a drive that starts later says nothing true about them.
if (startLap > 1 && raceTime === null) throw new Error('--start-lap needs --race-time');
const speed = Number(opt('speed', 10));
const cars = Number(opt('cars', 6));
const subSession = Number(opt('sub-session', Math.floor(Math.random() * 1e7)));
const clientId = opt('client-id', 'sim-client');
const driverSwapLap = Number(opt('driver-swap-lap', 0));
const yamlLagS = has('yaml-lag-s') ? Number(opt('yaml-lag-s', 0)) : null;
const playerOutLap = Number(opt('player-out-lap', 0));
const repairLeft = Number(opt('repair-left', 0));
const optRepairLeft = Number(opt('opt-repair-left', 0));
const outOfCarFromLap = Number(opt('out-of-car-from-lap', 0));
const accidentLap = Number(opt('accident-lap', 0));
const accidentPct = Number(opt('accident-pct', 0.5));
const stoppedS = Number(opt('stopped-s', 5));
const towS = Number(opt('tow-s', 20));
const repairS = Number(opt('repair-s', 40));
const optRepairS = Number(opt('opt-repair-s', 0));
const accidentKind = opt('accident-kind', 'tow');
if (!KINDS.includes(accidentKind))
  throw new Error(`--accident-kind must be one of ${KINDS.join(', ')}`);
const leaveCarS = Number(opt('leave-car-s', 0));
const accidentOpts = {
  stoppedS,
  towS,
  repairS,
  optRepairS,
  leaveCarAt: leaveCarS > 0 ? Number(opt('leave-car-at', 0)) : null,
  leaveCarS,
};
const skipAfterS = Number(opt('skip-after-s', 0));
const skipLeftS = Number(opt('skip-left-s', 60));
const clockUrl = opt('clock-url', 'http://127.0.0.1:3198');
if (skipAfterS > 0 && skipLeftS >= repairS - skipAfterS)
  throw new Error('--skip-left-s must be less than the repair time left at the skip');
const without = (cols, keys) =>
  Object.fromEntries(Object.entries(cols).filter(([k]) => !keys.includes(k)));
const incidentLap = Number(opt('incident-lap', 0));
const rivalPits = has('rival-pits');
const cautionLap = Number(opt('caution-lap', 0));
const cautionLaps = Number(opt('caution-laps', 2));
const yellowLap = Number(opt('yellow-lap', 0));
const blueLap = Number(opt('blue-lap', 0));
const PLAYER_USER_ID = Number(opt('player-id', 1000));
const playerName = opt('player-name', 'Sim Driver');
const playerNumber = String(opt('car-number', 7));
const playerCar = Number(opt('player-car', 0));
const teammateId = Number(opt('teammate-id', 2000));
const inCarFromLap = Number(opt('in-car-from-lap', 0));
if (!(playerCar >= 0 && playerCar < cars))
  throw new Error(`--player-car must be a car index below --cars (${cars})`);
/** Whether the client's driver is out of the car on this lap: the lean stream. */
const leanAt = (lap) =>
  (outOfCarFromLap > 0 && lap >= outOfCarFromLap) || (inCarFromLap > 0 && lap < inCarFromLap);

// irsdk_Flags and irsdk_SessionState (irsdk_defines.h).
const FLAG = {
  checkered: 0x1,
  white: 0x2,
  green: 0x4,
  yellow: 0x8,
  blue: 0x20,
  yellowWaving: 0x100,
  oneLapToGreen: 0x200,
  caution: 0x4000,
  cautionWaving: 0x8000,
};
const STATE_RACING = 4;
const STATE_CHECKERED = 5;
/** Sim seconds the checkered flag stays out after the line. */
const CHECKERED_FOR_S = 30;

/** The flags out at this point of the drive. No green under a caution: the hub's phase machine restarts on it. */
function flagsAt(lap, pct) {
  if (lap > laps) return FLAG.checkered;
  const inCaution = cautionLap > 0 && lap >= cautionLap && lap < cautionLap + cautionLaps;
  if (inCaution) {
    let flags = FLAG.caution;
    if (lap === cautionLap && pct < 0.15) flags |= FLAG.cautionWaving;
    if (lap === cautionLap + cautionLaps - 1) flags |= FLAG.oneLapToGreen;
    return flags;
  }
  let flags = finish && lap === laps ? FLAG.green | FLAG.white : FLAG.green;
  if (lap === yellowLap && pct >= 0.3 && pct < 0.6)
    flags |= pct < 0.4 ? FLAG.yellow | FLAG.yellowWaving : FLAG.yellow;
  if (lap === blueLap && pct >= 0.5 && pct < 0.8) flags |= FLAG.blue;
  return flags;
}

const LIVE_HZ = 60;
const SESSION_EVERY = 4; // 15 Hz
const redis = new Redis(REDIS_URL);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The server refuses telemetry from another major version (Docs/Specs/release-deployment.md §2), so the simulator
// announces the repo's own version, as the client does.
const CLIENT_VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

function columns(obj) {
  return Object.entries({ _client: clientId, _client_version: CLIENT_VERSION, ...obj }).flatMap(
    ([k, v]) => [k, Array.isArray(v) ? JSON.stringify(v) : String(v)],
  );
}

const LICENSES = ['A', 'B', 'C', 'D'];
function rating(i) {
  // Deterministic, varied ratings per car (v1.1 session-event fields).
  const subLevel = 150 + ((i * 97) % 349); // 1.50 – 4.98
  const cls = LICENSES[i % LICENSES.length];
  return {
    irating: 1200 + ((i * 613) % 3800),
    license_string: `${cls} ${(subLevel / 100).toFixed(2)}`,
    license_sub_level: subLevel,
  };
}

/** iRacing's short form, "Last, F": "Sim Driver" → "Driver, S". */
function abbrevOf(name) {
  const parts = name.trim().split(/\s+/);
  return parts.length < 2 ? name : `${parts.at(-1)}, ${parts[0][0]}`;
}

const drivers = Array.from({ length: cars }, (_, i) => {
  const player = i === playerCar;
  const name = player ? playerName : `Rival ${i}`;
  // Two cars never share a number: a rival that would take the player's moves past the field's range.
  const rivalNumber = String(10 + i) === playerNumber ? String(10 + cars) : String(10 + i);
  return {
    car_idx: i,
    user_id: player ? PLAYER_USER_ID : 1000 + i * 100,
    user_name: name,
    abbrev_name: player ? abbrevOf(playerName) : `${i}, Rival`,
    car_number: player ? playerNumber : rivalNumber,
    team_name: player ? 'Sim Racing Team' : '',
    car_class_id: 4029,
    car_class_short_name: 'GT3',
    car_screen_name: 'Sim Car GT3',
    is_spectator: false,
    is_pace_car: false,
    ...rating(i),
  };
});

/** The player's car after a driver swap (same car, new driver). */
const swapDriver = {
  user_id: teammateId,
  user_name: 'Relief Driver',
  abbrev_name: 'Driver, R',
  irating: 3125,
  license_string: 'A 4.12',
  license_sub_level: 412,
};
/** The player taking the car over from the team-mate (--in-car-from-lap). */
const playerDriver = { ...drivers[playerCar] };
if (inCarFromLap > 0) Object.assign(drivers[playerCar], swapDriver);

function sessionEvent(session = { session_type: 'Race' }) {
  return JSON.stringify({
    active: true,
    ts: Date.now(),
    client_id: clientId,
    track_name: 'simulated raceway',
    track_display_name: 'Simulated Raceway',
    track_config_name: 'Grand Prix',
    player_car_name: 'Sim Car GT3',
    player_car_idx: playerCar,
    player_user_id: PLAYER_USER_ID,
    ...session,
    wall_clock_time: new Date().toTimeString().slice(0, 8),
    session_id: subSession ? 1 : 0,
    sub_session_id: subSession,
    fuel_max_ltr: tank,
    max_fuel_pct: 1,
    drivers,
    camera_groups: [
      { group_num: 1, group_name: 'Nose' },
      { group_num: 2, group_name: 'Gearbox' },
      { group_num: 9, group_name: 'TV1' },
      { group_num: 10, group_name: 'TV2' },
      { group_num: 14, group_name: 'Chase' },
    ],
    // DriverInfo.DriverTires: CarIdxTireCompound below sends index 0 for every car.
    tire_compounds: [
      { index: 0, name: 'Hard' },
      { index: 1, name: 'Wet' },
    ],
  });
}

/** --fixture: publishes a recording's entries at their recorded pace (planReplay says what and when). */
async function replayFixture(file) {
  const plan = planReplay(readFileSync(file, 'utf8').split('\n'), {
    speed: has('speed') ? speed : 1,
    startMs: Date.now(),
    clientId: has('client-id') ? clientId : undefined,
    subSession: has('sub-session') ? subSession : undefined,
  });
  console.log(
    `[sim] fixture ${file}: ${plan.steps.length} entries over ${(plan.durationMs / 1000).toFixed(1)}s as ${plan.clientId}`,
  );
  const start = Date.now();
  for (const step of plan.steps) {
    const wait = step.atMs - (Date.now() - start);
    if (wait > 2) await sleep(wait);
    await redis.xadd(...step.args);
  }
  if (has('end')) {
    await redis.xadd(
      'iracing:events:session',
      '*',
      'payload',
      JSON.stringify({ active: false, ts: Date.now(), client_id: plan.clientId }),
    );
    console.log('[sim] session ended');
  }
  console.log('[sim] fixture done');
  await redis.quit();
}

/** --weekend: each state held for --state-s real seconds, the cars lapping whenever the state has them moving. */
async function runWeekend() {
  const stateS = Number(opt('state-s', 10));
  const publish = (stream, maxLen, obj) =>
    redis.xadd(stream, 'MAXLEN', '~', maxLen, '*', ...columns(obj));
  await redis.xadd(
    'iracing:events:connection',
    '*',
    'payload',
    JSON.stringify({ status: 'Connected', ts: Date.now(), client_id: clientId }),
  );
  console.log(`[sim] weekend: sub_session=${subSession}, ${stateS}s per state`);
  for (const [sessionNum, { sessionType, steps }] of WEEKEND.entries()) {
    let sessionTime = 0;
    let distance = 0; // laps
    let announced = false;
    for (const { state, name, chip, flags, moving } of steps) {
      console.log(`[sim] ${sessionType}: ${name} (SessionState ${state}) → expect "${chip}"`);
      const ticks = Math.round(stateS * LIVE_HZ);
      for (let tick = 0; tick < ticks; tick++) {
        const pct = distance % 1;
        const completed = Math.floor(distance);
        const dist = drivers.map((_, c) => Number(((pct + 1 - c * 0.03) % 1).toFixed(4)));
        await publish('iracing:telemetry:live', '3600', {
          _ts: Date.now(),
          SessionTime: sessionTime.toFixed(3),
          SessionNum: sessionNum,
          SessionState: state,
          SessionFlags: flags,
          PlayerCarIdx: playerCar,
          IsOnTrack: true,
          PlayerCarMyIncidentCount: 0,
          PlayerCarTeamIncidentCount: 0,
          PlayerCarDriverIncidentCount: 0,
          Lap: completed + 1,
          LapCompleted: completed,
          LapDistPct: pct.toFixed(4),
          OnPitRoad: false,
          Speed: moving ? 55 : 0,
          Gear: moving ? 5 : 0,
          RPM: moving ? 7200 : 900,
          AirTemp: 23.5,
          RelativeHumidity: 0.55,
          WindVel: 2.1,
          Skies: 1,
          CamCarIdx: playerCar,
          CamGroupNumber: 9,
          CamCameraNumber: 1,
          CarIdxLapDistPct: dist,
          CarIdxTrackSurface: drivers.map(() => 3),
        });
        // After the first frame of the new SessionNum, as the client does: the number moves before the YAML does.
        if (!announced) {
          announced = true;
          await redis.xadd(
            'iracing:events:session',
            '*',
            'payload',
            sessionEvent({ session_type: sessionType, session_num: sessionNum }),
          );
        }
        if (tick % SESSION_EVERY === 0)
          await publish('iracing:telemetry:session', '900', {
            _ts: Date.now(),
            FuelLevel: fuel.toFixed(3),
            FuelLevelPct: (fuel / tank).toFixed(4),
            SessionLapsRemain: 32767,
            SessionTimeRemain: Math.max(0, 1800 - sessionTime).toFixed(1),
            PlayerCarPosition: playerCar + 1,
            PlayerCarClassPosition: playerCar + 1,
            CarIdxPosition: drivers.map((_, c) => c + 1),
            CarIdxClassPosition: drivers.map((_, c) => c + 1),
            CarIdxLapCompleted: drivers.map(() => completed),
            CarIdxLastLapTime: drivers.map(() => lapTime),
            CarIdxBestLapTime: drivers.map(() => lapTime),
            CarIdxEstTime: drivers.map(() => lapTime),
            CarIdxF2Time: drivers.map((_, c) => c * 1.5),
            CarIdxOnPitRoad: drivers.map(() => false),
          });
        sessionTime += 1 / LIVE_HZ;
        if (moving) distance += 1 / (LIVE_HZ * lapTime);
        if (tick % 6 === 5) await sleep(100);
      }
    }
  }
  if (has('end'))
    await redis.xadd(
      'iracing:events:session',
      '*',
      'payload',
      JSON.stringify({ active: false, ts: Date.now(), client_id: clientId }),
    );
  console.log('[sim] weekend done');
  await redis.quit();
}

async function main() {
  if (opt('fixture')) return replayFixture(opt('fixture'));
  if (has('weekend')) return runWeekend();
  console.log(
    `[sim] sub_session=${subSession} laps=${laps} lap=${lapTime}s burn=${burn}L fuel=${fuel}L speed=${speed}x`,
  );
  for (const [name, at] of [
    ['yellow-lap', yellowLap],
    ['blue-lap', blueLap],
  ]) {
    if (at > laps)
      console.warn(`[sim] --${name} ${at} is after the last lap driven (${laps}): no flag`);
  }
  if (yellowLap > 0 && yellowLap <= laps) console.log(`[sim] local yellow on lap ${yellowLap}`);
  if (blueLap > 0 && blueLap <= laps) console.log(`[sim] blue flag for us on lap ${blueLap}`);
  if (cautionLap > laps)
    console.warn(
      `[sim] --caution-lap ${cautionLap} is after the last lap driven (${laps}): no caution`,
    );
  else if (cautionLap > 0)
    console.log(
      `[sim] caution on laps ${cautionLap}–${Math.min(laps, cautionLap + cautionLaps - 1)}`,
    );
  if (finish) console.log(`[sim] white flag on lap ${laps}, checkered after it`);
  await redis.xadd(
    'iracing:events:connection',
    '*',
    'payload',
    JSON.stringify({ status: 'Connected', ts: Date.now(), client_id: clientId }),
  );
  await redis.xadd('iracing:events:session', '*', 'payload', sessionEvent());

  const dt = 1 / LIVE_HZ;
  const stepsPerLap = Math.round(lapTime * LIVE_HZ);
  let sessionTime = 0;
  let tick = 0;
  // The laps the car has completed: the published lap numbers. The loop's `lap` counts the laps driven in this run.
  let lapCompleted = startLap - 1;
  const offsets = drivers.map((_, i) => i * 0.03);
  let myIncidents = 0;
  let teamIncidents = 0;
  let yamlSwapAt = null; // session time at which the lagged YAML update is due
  let swapped = false;
  // The accident (--accident-lap): when it began (wall clock), its last logged phase, and the laps the field has driven
  // on while the player's car was held.
  let accidentAt = null;
  let accidentLogged = null;
  // Time the accident has skipped over, which only its own phases count (see --skip-after-s).
  let skippedMs = 0;
  let fieldExtra = 0;
  /** Pit road occupancy for any car at this point of the lap. */
  const carOnPit = (c, lap, pct) => {
    const stopLap = c === playerCar ? pitLap : rivalPits ? 2 + c : 0;
    if (stopLap <= 0) return false;
    return (lap === stopLap && pct > 0.92) || (lap === stopLap + 1 && pct < 0.06);
  };

  // When the race ends, one more pass after the last lap: the cool-down under the checkered flag, not counted as a lap.
  for (let lap = 1; lap <= laps + (finish ? 1 : 0); lap++) {
    const coolDown = lap > laps;
    const pitting = lap === pitLap;
    const outLap = lap === pitLap + 1 && pitLap > 0;
    const steps = coolDown ? Math.round(CHECKERED_FOR_S * LIVE_HZ) : stepsPerLap;
    if (coolDown) console.log(`[sim] checkered flag (${CHECKERED_FOR_S}s cool-down)`);
    // `i` holds while the accident runs, so one-off events fire only on the first tick at each step.
    let lastI = -1;
    for (let i = 0; i < steps; ) {
      const fresh = i !== lastI;
      lastI = i;
      const pct = i / stepsPerLap;
      const playerOut = playerOutLap > 0 && lap > playerOutLap;
      // The driver out of the car: for a lap (the lean stream), or in an accident (--leave-car-at).
      if (
        fresh &&
        lap === accidentLap &&
        i === Math.floor(accidentPct * stepsPerLap) &&
        !playerOut
      ) {
        accidentAt = Date.now();
        myIncidents += INCIDENT_POINTS;
        teamIncidents += INCIDENT_POINTS;
      }
      const accidentS = () => (Date.now() + skippedMs - accidentAt) / 1000;
      const stateAt = () =>
        accidentAt === null ? null : accidentState(accidentKind, accidentS(), accidentOpts);
      let accident = stateAt();
      if (skipAfterS > 0 && skippedMs === 0 && accident?.phase === 'repair') {
        const intoRepair = accidentS() - repairStartS(accidentKind, accidentOpts);
        if (intoRepair >= skipAfterS) {
          const ms = Math.round((repairS - skipLeftS - intoRepair) * 1000);
          // The server first, so its clock and the repair time move together.
          const res = await fetch(`${clockUrl}/skip?ms=${ms}`, { method: 'POST' });
          if (!res.ok) throw new Error(`the server's clock refused the skip: ${res.status}`);
          skippedMs = ms;
          console.log(`[sim] clock-skip ${ms}`);
          accident = stateAt();
        }
      }
      const lean = leanAt(lap) || (accident !== null && !accident.carScope);
      const driverOut = leanAt(lap) || (accident !== null && !accident.inCar);
      if (accidentAt !== null && accident?.phase !== accidentLogged) {
        accidentLogged = accident?.phase ?? null;
        console.log(
          accident
            ? `[sim] accident: ${accident.phase} (${Math.round(accident.left)}s)`
            : '[sim] accident over: back on track',
        );
        if (!accident) accidentAt = null;
      }
      const onPitRoad = accident
        ? accident.onPitRoad
        : (pitting && pct > 0.92) || (outLap && pct < 0.06);
      if (fresh && lap === inCarFromLap && i === 0) {
        // iRacing publishes a session-info update when the driver changes.
        Object.assign(drivers[playerCar], playerDriver);
        await redis.xadd('iracing:events:session', '*', 'payload', sessionEvent());
        console.log(
          `[sim] ${playerDriver.user_name} gets in car #${drivers[playerCar].car_number}`,
        );
      }
      if (fresh && lap === incidentLap && i === Math.floor(stepsPerLap / 2)) {
        if (!playerOut) myIncidents += 2;
        teamIncidents += 2;
      }
      if (yamlLagS !== null && lap === driverSwapLap + 1 && pct >= 0.06 && yamlSwapAt === null) {
        yamlSwapAt = sessionTime + yamlLagS;
      }
      if (yamlSwapAt !== null && !swapped && sessionTime >= yamlSwapAt) {
        swapped = true;
        Object.assign(drivers[playerCar], swapDriver);
        await redis.xadd('iracing:events:session', '*', 'payload', sessionEvent());
        console.log(`[sim] YAML now shows ${swapDriver.user_name} (lag ${yamlLagS}s)`);
      }
      const inStall = accident ? accident.inStall : pitting && pct > 0.96;
      if (inStall && !accident && fuel < refuelTo)
        fuel = Math.min(refuelTo, fuel + (2.5 * dt * LIVE_HZ) / 4);
      else if (!onPitRoad && !accident) fuel -= burn / stepsPerLap;
      const ts = Date.now();
      const dist = drivers.map(
        (_, c) => (pct + (c === playerCar ? 0 : fieldExtra) + 1 - offsets[c]) % 1,
      );
      if (!playerOut)
        await redis.xadd(
          'iracing:telemetry:live',
          'MAXLEN',
          '~',
          '3600',
          '*',
          ...columns(
            without(
              {
                _ts: ts,
                SessionTime: sessionTime.toFixed(3),
                SessionNum: 0,
                SessionState: coolDown ? STATE_CHECKERED : STATE_RACING,
                SessionFlags: flagsAt(lap, pct),
                PlayerCarIdx: playerCar,
                IsOnTrack: !driverOut,
                PlayerCarMyIncidentCount: myIncidents,
                PlayerCarTeamIncidentCount: teamIncidents,
                PlayerCarDriverIncidentCount: myIncidents,
                Lap: lapCompleted + 1,
                LapCompleted: lapCompleted,
                LapDistPct: pct.toFixed(4),
                OnPitRoad: onPitRoad,
                PlayerCarInPitStall: inStall,
                PlayerCarTowTime: accident ? accident.towTime.toFixed(1) : 0,
                PitstopActive: accident ? accident.pitstopActive : inStall,
                PitSvFuel: Math.max(0, refuelTo - fuel).toFixed(1),
                Speed: accident ? accident.speed : onPitRoad ? 22 : 55 + 10 * Math.sin(pct * 6.28),
                Gear: accident ? 0 : onPitRoad ? 2 : 5,
                RPM: 7200,
                Throttle: 0.9,
                Brake: 0,
                LatAccel: 1.2,
                LongAccel: 0.4,
                AirTemp: 23.5,
                RelativeHumidity: 0.55,
                WindVel: 2.1,
                Skies: 1,
                CamCarIdx: playerCar,
                CamGroupNumber: 9,
                CamCameraNumber: 1,
                CarIdxLapDistPct: dist.map((d) => Number(d.toFixed(4))),
                CarIdxTrackSurface: drivers.map((_, c) =>
                  c === playerCar && accident ? accident.surface : 3,
                ),
              },
              lean ? PLAYER_LIVE : [],
            ),
          ),
        );
      if (tick % SESSION_EVERY === 0) {
        const lapsRemain = raceTime === null ? Math.max(0, raceLaps - lapCompleted) : 32767;
        const timeRemain = raceTime === null ? 604800 : Math.max(0, raceTime - sessionTime);
        await redis.xadd(
          'iracing:telemetry:session',
          'MAXLEN',
          '~',
          '900',
          '*',
          ...columns(
            without(
              {
                _ts: ts,
                FuelLevel: fuel.toFixed(3),
                FuelLevelPct: (fuel / tank).toFixed(4),
                FuelUsePerHour: ((burn * 3600) / lapTime).toFixed(2),
                WaterTemp: 88,
                OilTemp: 102,
                LapLastLapTime: lapCompleted > 0 ? lapTime : -1,
                LapBestLapTime: lapCompleted > 0 ? lapTime : -1,
                LapCurrentLapTime: (pct * lapTime).toFixed(3),
                LapDeltaToBestLap: 0,
                SessionLapsRemain: lapsRemain,
                SessionTimeRemain: timeRemain.toFixed(1),
                IncidentCount: 0,
                PlayerCarPosition: playerCar + 1,
                PlayerCarClassPosition: playerCar + 1,
                CarIdxPosition: drivers.map((_, c) => c + 1),
                CarIdxClassPosition: drivers.map((_, c) => c + 1),
                CarIdxLapCompleted: drivers.map(() => lapCompleted),
                CarIdxLastLapTime: drivers.map((_, c) => lapTime + c * 0.2),
                CarIdxBestLapTime: drivers.map((_, c) => lapTime + c * 0.1),
                CarIdxEstTime: drivers.map(() => lapTime),
                CarIdxF2Time: drivers.map((_, c) => c * 1.5),
                CarIdxOnPitRoad: drivers.map((_, c) =>
                  c === playerCar ? onPitRoad : carOnPit(c, lap, pct),
                ),
                CarIdxTireCompound: drivers.map(() => 0),
                CarIdxFastRepairsUsed: drivers.map(() => 0),
                CarIdxSessionFlags: drivers.map((_, c) =>
                  c === playerCar ? flagsAt(lap, pct) & FLAG.blue : 0,
                ),
                PitSvFlags: 0x10 | 0x0f,
                PitRepairLeft: accident ? accident.repairLeft.toFixed(1) : repairLeft,
                PitOptRepairLeft: accident ? accident.optRepairLeft.toFixed(1) : optRepairLeft,
              },
              lean ? PLAYER_SESSION : [],
            ),
          ),
        );
      }
      tick++;
      sessionTime += dt;
      if (accident) fieldExtra += dt / lapTime;
      else i++;
      if (tick % 6 === 0) await sleep((6 * dt * 1000) / (accident ? 1 : speed));
    }
    if (coolDown) break;
    lapCompleted++;
    const leanNote = leanAt(lap) ? ' (driver out of the car: lean stream)' : '';
    console.log(
      `[sim] lap ${lapCompleted} done — fuel ${fuel.toFixed(2)} L${pitting ? ' (pit stop)' : ''}${leanNote}`,
    );
    if (lap === driverSwapLap && yamlLagS === null) {
      // iRacing publishes a session-info update when a team car changes driver.
      Object.assign(drivers[playerCar], swapDriver);
      await redis.xadd('iracing:events:session', '*', 'payload', sessionEvent());
      console.log(
        `[sim] driver swap: ${swapDriver.user_name} takes over car #${drivers[playerCar].car_number}`,
      );
    }
  }
  // Cross the final line so the last lap closes.
  await redis.xadd(
    'iracing:telemetry:live',
    '*',
    ...columns(
      without(
        {
          _ts: Date.now(),
          SessionTime: sessionTime.toFixed(3),
          SessionNum: 0,
          PlayerCarIdx: playerCar,
          LapCompleted: lapCompleted,
          OnPitRoad: false,
        },
        leanAt(laps) ? PLAYER_LIVE : [],
      ),
    ),
  );

  if (has('end')) {
    await redis.xadd(
      'iracing:events:session',
      '*',
      'payload',
      JSON.stringify({ active: false, ts: Date.now(), client_id: clientId }),
    );
    console.log('[sim] session ended');
  }
  await redis.quit();
}

main().catch((err) => {
  console.error('[sim] failed:', err);
  process.exit(1);
});
