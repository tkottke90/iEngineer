import { spawn } from 'node:child_process';
import path from 'node:path';

// A racing PC for the functional suites: scripts/simulate-session.mjs publishes an iRacing session to Redis in the
// client's real wire format, and the e2e server consumes it like any other (Docs/Specs/contracts/redis-streams.md).
// The telemetry streams are not prefixed: a dev server on the same Redis sees these sessions too.

const SIMULATOR = path.join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'simulate-session.mjs',
);

// The server's own Redis user, as in config.template.yaml: the simulator's default user exists only where the shared
// development client user was created, which CI's containers leave out.
// The API server's clock control (e2e/Environment/clock.mjs), which the simulator moves with its own repair skip.
export const CLOCK_URL = process.env.E2E_CLOCK_URL ?? 'http://127.0.0.1:3198';

const REDIS_URL =
  process.env.E2E_REDIS_URL ?? 'redis://iengineer-server:iengineer-server-dev@localhost:6379';

export interface Drive {
  /** The iRacing subsession: an existing race's session base continues that race. */
  subSession: string;
  /** The team's car (PlayerCarIdx). */
  carIdx: number;
  /** The iRacing customer id of the driver in the car. */
  driverId: string;
  /** Their name and the car's number in the session YAML [Sim Driver, #7]. */
  driverName?: string;
  carNumber?: string;
  /** The first lap driven: the race's next lap, to continue it. */
  startLap: number;
  laps: number;
  lapTimeS: number;
  /** The racing PC publishing it. */
  clientId?: string;
  /** The race's time left when the drive starts, in seconds [12 h]: what the session's time remaining counts down from. */
  raceTimeLeftS?: number;
  /** Cars in the field [carIdx + 1]: at least enough to reach the team's car index. */
  cars?: number;
  /** Time compression [25]. */
  speed?: number;
  /** Rival c pits at the end of the c + 2nd lap driven. */
  rivalPits?: boolean;
  /** A local yellow on this lap driven. */
  yellowLap?: number;
  /** +2 incidents on this lap driven. */
  incidentLap?: number;
  /** Litres at the start, the tank's capacity, and litres a green lap burns. */
  fuel?: number;
  tank?: number;
  burn?: number;
  /** Seconds of required and of optional repairs in the pit menu, for the whole drive [0]. */
  repairLeftS?: number;
  optRepairLeftS?: number;
  /**
   * A crash on this lap driven (real time): stopped off track, towed to its stall (the tow time counts down there), then
   * repaired in the stall, as iRacing sent it in the staged runs (fixtures/crash-telemetry/).
   */
  accidentLap?: number;
  /** `tow` [the default], `tow-no-repair`, or `drive-in` (the car drives to the pits and is repaired in the stall). */
  accidentKind?: 'tow' | 'tow-no-repair' | 'drive-in';
  /** How far into the lap it comes, 0 to 1 [0.5]. */
  accidentPct?: number;
  /** The accident's phases, in seconds [5, 20, 40, 0]. The optional repair follows the repair. */
  stoppedS?: number;
  towS?: number;
  repairS?: number;
  optRepairS?: number;
  /** The driver leaves the car `leaveCarAt` seconds after the crash, for `leaveCarS`: the Car-scope fields stop. */
  leaveCarAt?: number;
  leaveCarS?: number;
  /**
   * Skip ahead in the repair, `skipAfterS` seconds into it: it jumps to `skipLeftS` left, and the server's clock moves
   * the same time. The suite moves the browser's clock when `skipped` resolves.
   */
  skipAfterS?: number;
  skipLeftS?: number;
}

export interface RunningDrive {
  /** Resolves with the milliseconds the clocks skipped once the simulator has moved the server's; never without a skip. */
  skipped: Promise<number>;
  /** Resolves once the simulator has published every lap, or is stopped; rejects with its output if it fails. */
  finished: Promise<void>;
  /** Stops the simulator if it is still publishing. */
  stop(): void;
}

/** Starts driving `laps` laps and returns at once, for a suite that watches the race while it runs. */
export function startDrive(drive: Drive): RunningDrive {
  const optional = (flag: string, value: number | string | undefined) =>
    value === undefined ? [] : [[flag, value]];
  const args = [
    SIMULATOR,
    ['--sub-session', drive.subSession],
    ['--client-id', drive.clientId ?? 'e2e-racing-pc'],
    ['--player-car', drive.carIdx],
    ['--player-id', drive.driverId],
    ...optional('--player-name', drive.driverName),
    ...optional('--car-number', drive.carNumber),
    ['--cars', drive.cars ?? drive.carIdx + 1],
    // A timed race: a lap race would count its laps from 1 and wave the checkered flag.
    ['--race-time', Math.round(drive.raceTimeLeftS ?? 12 * 3600)],
    ['--start-lap', drive.startLap],
    ['--laps', drive.laps],
    ['--lap-time', drive.lapTimeS],
    ['--speed', drive.speed ?? 25],
    ...(drive.rivalPits ? ['--rival-pits'] : []),
    ...optional('--yellow-lap', drive.yellowLap),
    ...optional('--incident-lap', drive.incidentLap),
    ...optional('--fuel', drive.fuel),
    ...optional('--tank', drive.tank),
    ...optional('--burn', drive.burn),
    ...optional('--repair-left', drive.repairLeftS),
    ...optional('--opt-repair-left', drive.optRepairLeftS),
    ...optional('--accident-lap', drive.accidentLap),
    ...optional('--accident-kind', drive.accidentKind),
    ...optional('--accident-pct', drive.accidentPct),
    ...optional('--stopped-s', drive.stoppedS),
    ...optional('--tow-s', drive.towS),
    ...optional('--repair-s', drive.repairS),
    ...optional('--opt-repair-s', drive.optRepairS),
    ...optional('--leave-car-at', drive.leaveCarAt),
    ...optional('--leave-car-s', drive.leaveCarS),
    ...optional('--skip-after-s', drive.skipAfterS),
    ...optional('--skip-left-s', drive.skipLeftS),
    ...(drive.skipAfterS ? [['--clock-url', CLOCK_URL]] : []),
  ].flatMap((a) => (Array.isArray(a) ? a.map(String) : [a]));

  const sim = spawn(process.execPath, args, { env: { ...process.env, REDIS_URL } });
  // A stop is asked for, not a failure: nobody may be awaiting `finished` by then, and a rejection would go unhandled.
  let stopped = false;
  let onSkip: (ms: number) => void = () => {};
  const skipped = new Promise<number>((resolve) => (onSkip = resolve));
  const finished = new Promise<void>((resolve, reject) => {
    let output = '';
    sim.stdout.on('data', (d) => {
      output += d;
      const skip = /\[sim\] clock-skip (-?\d+)/.exec(String(d));
      if (skip) onSkip(Number(skip[1]));
    });
    sim.stderr.on('data', (d) => (output += d));
    sim.on('error', reject);
    sim.on('exit', (code) =>
      code === 0 || stopped
        ? resolve()
        : reject(new Error(`The simulator exited with ${code}:\n${output}`)),
    );
  });
  return {
    skipped,
    finished,
    stop: () => {
      if (sim.exitCode !== null || sim.signalCode !== null) return;
      stopped = true;
      sim.kill();
    },
  };
}

/** Drives `laps` laps, then resolves once the simulator has published them all; rejects with its output if it fails. */
export function driveLaps(drive: Drive): Promise<void> {
  return startDrive(drive).finished;
}
