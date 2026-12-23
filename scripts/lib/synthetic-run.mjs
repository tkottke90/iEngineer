/**
 * A synthetic recording in the wire encoding, for the report script's tests and for trying the
 * report with no session: a four-car field, and the player's car crashing, being towed,
 * repaired and rejoining (or spinning, or making a normal pit stop).
 * The figures are invented; they are not what iRacing reports (Docs/Specs/crash-telemetry-capture.md).
 */

export const TRACK_M = 5000;
export const T0 = 1_700_000_000_000;
const LIVE_DT = 1 / 60;

export const driving = { speed: 55, surface: 3, onPit: false };

/** The player's car as a function of the second, for each scenario. */
export const scripts = {
  // Crash at 20 s, stopped to 25 s, then (as in the staged runs) out of the world for 0.2 s and in
  // its stall, where the tow counts down to 45 s and the repair to 75 s; back on track at 80 s.
  crash(t) {
    if (t < 20) return driving;
    const inc = { incidents: 4 };
    if (t < 25) return { ...inc, speed: 0, surface: 0, onPit: false };
    if (t < 25.2) return { ...inc, speed: 0, surface: -1, onPit: false, tow: 45 - t };
    if (t < 45)
      return {
        ...inc,
        pct: 0.97,
        speed: 0,
        surface: 1,
        onPit: true,
        inStall: true,
        tow: 45 - t,
      };
    if (t < 75)
      return {
        ...inc,
        pct: 0.97,
        speed: 0,
        surface: 1,
        onPit: true,
        inStall: true,
        repair: 75 - t,
      };
    if (t < 80) return { ...inc, speed: (t - 75) * 4, surface: 2, onPit: true };
    return { ...inc, speed: Math.min(55, 20 + (t - 80) * 7), surface: 3, onPit: false };
  },
  // A spin: stopped on track for 5 s, no contact counted, then on its way.
  spin(t) {
    if (t >= 20 && t < 25) return { speed: 0, surface: 0, onPit: false };
    return driving;
  },
  // A normal stop in the stall (see stopScript for the length).
  stop: (stallS) => (t) => {
    if (t < 20) return driving;
    if (t < 22) return { speed: 20, surface: 2, onPit: true };
    if (t < 22 + stallS) return { pct: 0.97, speed: 0, surface: 1, onPit: true, inStall: true };
    if (t < 26 + stallS) return { speed: (t - 22 - stallS) * 5, surface: 2, onPit: true };
    return driving;
  },
};

/**
 * A recording in the wire encoding (Docs/Specs/contracts/redis-streams.md): the live stream at
 * 60 Hz, the session stream at 15 Hz. `direct: false` leaves out what a client with a teammate
 * driving does not send.
 */
export function makeRecording(script, { durationS = 100, direct = true } = {}) {
  const lines = [{ t: T0, kind: 'session_event', payload: { player_car_idx: 0, drivers: [] } }];
  let pct = 0.9;
  const others = [0.2, 0.5, 0.7];
  for (let tick = 0, t = 0; t <= durationS; tick++, t = tick * LIVE_DT) {
    const p = script(t);
    pct = p.pct ?? (pct + (p.speed * LIVE_DT) / TRACK_M) % 1;
    const ts = Math.round(T0 + t * 1000);
    const dist = [p.surface === -1 ? -1 : pct, ...others.map((o) => (o + (55 * t) / TRACK_M) % 1)];
    const live = {
      _ts: ts,
      PlayerCarIdx: 0,
      CarIdxLapDistPct: dist.map((d) => Number(d.toFixed(5))),
      CarIdxTrackSurface: [p.surface, 3, 3, 3],
    };
    // `out: true` is the driver out of the car: the client keeps its Client-scope fields and drops the rest.
    if (direct) {
      Object.assign(live, {
        IsOnTrack: p.out !== true,
        PlayerCarMyIncidentCount: p.incidents ?? 0,
        PlayerCarTeamIncidentCount: p.incidents ?? 0,
        PlayerCarTowTime: (p.tow ?? 0).toFixed(2),
      });
      if (p.out !== true)
        Object.assign(live, {
          OnPitRoad: p.onPit,
          PlayerCarInPitStall: p.inStall === true,
          PitstopActive: p.inStall === true,
          PlayerCarDriverIncidentCount: p.incidents ?? 0,
          Speed: p.speed.toFixed(2),
        });
    }
    lines.push({ t: ts + 3, kind: 'live_entry', id: `${ts}-0`, fields: wire(live) });
    if (tick % 4 === 0) {
      const session = {
        _ts: ts,
        CarIdxOnPitRoad: [p.onPit ? 1 : 0, 0, 0, 0],
        CarIdxLapCompleted: [3, 3, 3, 3],
      };
      if (direct && p.out !== true)
        Object.assign(session, {
          PitRepairLeft: (p.repair ?? 0).toFixed(2),
          PitOptRepairLeft: '0',
        });
      lines.push({ t: ts + 3, kind: 'session_entry', id: `${ts}-1`, fields: wire(session) });
    }
  }
  return lines;
}

/** Encodes each field as the client does: strings, arrays as JSON, booleans as words. */
function wire(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, Array.isArray(v) ? JSON.stringify(v) : String(v)]),
  );
}
