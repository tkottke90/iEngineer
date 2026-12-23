/**
 * The player's car through an accident, as iRacing reports it (Docs/Research/crash-telemetry.md,
 * Docs/Specs/crash-fixtures-and-simulator.md): `accidentState(kind, s, opts)` is the state `s` seconds
 * after contact. Pure; scripts/simulate-session.mjs plays it, and scripts/accident-scenario.test.mjs
 * checks it against the recorded fixtures in fixtures/crash-telemetry/.
 *
 * Kinds:
 *   tow            stopped on track, then in its pit stall with the tow time counting down there, then the
 *                  required repair, then the optional repair, then out
 *   tow-no-repair  the same with nothing to repair: the car leaves when the tow ends
 *   drive-in       the car keeps moving and drives to the pits; the repair starts in the stall
 */

export const KINDS = ['tow', 'tow-no-repair', 'drive-in'];

/** Seconds. The first three are the simulator's long-standing defaults, kept short for the e2e suites. */
export const DEFAULTS = {
  /** Stopped on track before the tow (tow kinds). */
  stoppedS: 5,
  /** The tow wait in the stall. */
  towS: 20,
  /** The required repair (PitRepairLeft counting down). */
  repairS: 40,
  /** The optional repair that follows it (PitOptRepairLeft counting down). */
  optRepairS: 0,
  /** Out of the world on the way to the stall (surface -1). */
  flashS: 0.2,
  /** In the stall after the last counter, until the stall flag goes off. */
  releaseS: 0.8,
  /** On pit road leaving the stall (surface 2). */
  exitS: 15,
  /** Moving damaged before the pit approach (drive-in). */
  driveS: 10,
  /** On the pit approach (drive-in). */
  approachS: 15,
  /** The driver leaves the car this many seconds after contact, for `leaveCarS` seconds. Null: never. */
  leaveCarAt: null,
  leaveCarS: 0,
};

/** The client stops sending Car-scope fields once the driver has been out of the car this long. */
const GATE_S = 1;
/** Points added to the incident counts at contact. */
export const INCIDENT_POINTS = 4;

function options(kind, opts) {
  if (!KINDS.includes(kind)) throw new Error(`unknown accident kind ${kind} (${KINDS.join(', ')})`);
  const o = { ...DEFAULTS, ...opts };
  if (kind === 'tow-no-repair') {
    o.repairS = 0;
    o.optRepairS = 0;
  }
  return o;
}

/** The accident's phases in order, with their start and end in seconds after contact. */
export function phases(kind, opts) {
  const o = options(kind, opts);
  const list =
    kind === 'drive-in'
      ? [
          ['limp', o.driveS],
          ['approach', o.approachS],
        ]
      : [
          ['stopped', o.stoppedS],
          ['flash', o.flashS],
          ['tow', o.towS],
        ];
  list.push(['repair', o.repairS], ['optional', o.optRepairS], ['release', o.releaseS]);
  list.push(['exit', o.exitS]);
  let at = 0;
  return list
    .filter(([, length]) => length > 0)
    .map(([name, length]) => ({ name, from: at, to: (at += length) }));
}

/** Seconds from contact to the car being back on track. */
export function accidentLength(kind, opts) {
  return phases(kind, opts).at(-1).to;
}

/** When the required repair starts, which the simulator's clock skip counts from. */
export function repairStartS(kind, opts) {
  return phases(kind, opts).find((p) => p.name === 'repair')?.from ?? null;
}

/**
 * The state `s` seconds after contact, or null once the car is back on track. A field the client
 * would not send is null: the Car-scope fields while the driver is out of the car, which the
 * counters keep running under.
 */
export function accidentState(kind, s, opts) {
  const o = options(kind, opts);
  const phase = phases(kind, opts).find((p) => s >= p.from && s < p.to);
  if (!phase) return null;
  const left = phase.to - s;

  const out = o.leaveCarAt !== null && s >= o.leaveCarAt && s < o.leaveCarAt + o.leaveCarS;
  const carScope = !out || s - o.leaveCarAt < GATE_S;

  const inStallPhase = ['tow', 'repair', 'optional', 'release'].includes(phase.name);
  const state = {
    phase: phase.name,
    left,
    inCar: !out,
    carScope,
    surface: { stopped: 0, flash: -1, approach: 2, exit: 2, limp: 3 }[phase.name] ?? 1,
    onPitRoad: phase.name !== 'stopped' && phase.name !== 'flash' && phase.name !== 'limp',
    inStall: inStallPhase,
    pitstopActive: phase.name === 'repair' || phase.name === 'optional',
    towTime: phase.name === 'flash' ? o.towS : phase.name === 'tow' ? left : 0,
    repairLeft: phase.name === 'repair' ? left : 0,
    // Held at its start value while the required repair runs, then counted down.
    optRepairLeft: phase.name === 'repair' ? o.optRepairS : phase.name === 'optional' ? left : 0,
    speed: { limp: 30, approach: 15, exit: 15, release: 0.5 }[phase.name] ?? 0,
    incidentPoints: INCIDENT_POINTS,
  };
  if (!carScope)
    for (const k of [
      'onPitRoad',
      'inStall',
      'pitstopActive',
      'repairLeft',
      'optRepairLeft',
      'speed',
    ])
      state[k] = null;
  return state;
}
