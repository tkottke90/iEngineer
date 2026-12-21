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
const REDIS_URL =
  process.env.E2E_REDIS_URL ?? 'redis://iengineer-server:iengineer-server-dev@localhost:6379';

export interface Drive {
  /** The iRacing subsession: an existing race's session base continues that race. */
  subSession: string;
  /** The team's car (PlayerCarIdx). */
  carIdx: number;
  /** The iRacing customer id of the driver in the car. */
  driverId: string;
  /** The first lap driven: the race's next lap, to continue it. */
  startLap: number;
  laps: number;
  lapTimeS: number;
  /** The racing PC publishing it. */
  clientId?: string;
}

/** Drives `laps` laps, then resolves once the simulator has published them all; rejects with its output if it fails. */
export function driveLaps(drive: Drive): Promise<void> {
  const args = [
    SIMULATOR,
    ['--sub-session', drive.subSession],
    ['--client-id', drive.clientId ?? 'e2e-racing-pc'],
    ['--player-car', drive.carIdx],
    ['--player-id', drive.driverId],
    // The field has to reach the team's car index.
    ['--cars', drive.carIdx + 1],
    // A timed race: a lap race would count its laps from 1 and wave the checkered flag.
    ['--race-time', 12 * 3600],
    ['--start-lap', drive.startLap],
    ['--laps', drive.laps],
    ['--lap-time', drive.lapTimeS],
    ['--speed', 25],
  ].flatMap((a) => (Array.isArray(a) ? a.map(String) : [a]));

  return new Promise((resolve, reject) => {
    const sim = spawn(process.execPath, args, { env: { ...process.env, REDIS_URL } });
    let output = '';
    sim.stdout.on('data', (d) => (output += d));
    sim.stderr.on('data', (d) => (output += d));
    sim.on('error', reject);
    sim.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`The simulator exited with ${code}:\n${output}`)),
    );
  });
}
