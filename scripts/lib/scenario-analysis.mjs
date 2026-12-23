/**
 * Reads a `record-session-events.mjs --full` recording and works out what an
 * incident (crash, tow, repair in the pits, rejoin) looked like in it, two ways
 * (Docs/Specs/crash-telemetry-capture.md):
 *
 *   direct    the player's own fields: incident counts, PlayerCarTowTime,
 *             PitRepairLeft, PlayerCarInPitStall, Speed, ...
 *   inferred  one car's CarIdx* entries only: CarIdxTrackSurface and
 *             CarIdxLapDistPct (60 Hz stream), CarIdxOnPitRoad (15 Hz stream),
 *             as when a teammate drives, or for any other car
 *
 * Pure functions, no I/O: scripts/scenario-report.mjs reads and writes.
 * The inferred rules are the design's hypotheses; they are tuned on real runs.
 */

/** Thresholds, in m/s and seconds. The inferred view derives its speeds from lap distance. */
export const DEFAULTS = {
  /** Window the speed derived from CarIdxLapDistPct is taken over. */
  windowS: 1,
  /** Above this a car is moving. */
  movingMps: 5,
  /** Below this a car is stopped. */
  stoppedMps: 1.5,
  /** A car stopped on track this long is in an incident (a spin that recovers counts). */
  stopMinS: 3,
  /** A stall dwell longer than this is flagged as a probable repair even with no incident before it. */
  longDwellS: 90,
  /** A long stall dwell this soon after a car recovered from an incident is its repair. */
  linkS: 300,
  /** An inferred incident belongs to a direct one when it stopped no more than this before it, or this long after it. A tow is the driver's choice, so the wait can be long. */
  matchBeforeS: 5,
  matchAfterS: 180,
  /** Track length when it cannot be estimated from the player's Speed. */
  fallbackTrackM: 5000,
};

/** irsdk_TrkLoc. */
export const SURFACE = {
  notInWorld: -1,
  offTrack: 0,
  inPitStall: 1,
  approachingPits: 2,
  onTrack: 3,
};

// ---------------------------------------------------------------- reading

/** One wire field (Docs/Specs/contracts/redis-streams.md): "" is missing, never 0. */
export function decodeField(name, raw) {
  if (typeof raw !== 'string') return raw ?? null;
  if (name.startsWith('_') && name !== '_ts') return raw; // _client, _client_version: strings
  if (raw === '') return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw[0] === '[') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

function decodeFields(fields) {
  const o = {};
  for (const [k, v] of Object.entries(fields ?? {})) o[k] = decodeField(k, v);
  return o;
}

/**
 * Parses the recording's lines (already JSON.parsed, or strings) into entries in file order.
 * Times are seconds from the first entry, taken from the publisher's `_ts` where there is one.
 */
export function readRecording(lines) {
  const parsed = [];
  for (const l of lines) {
    if (typeof l === 'string') {
      if (!l.trim()) continue;
      try {
        parsed.push(JSON.parse(l));
      } catch {
        /* a line cut short by Ctrl+C */
      }
    } else parsed.push(l);
  }
  const rawEntries = parsed.filter((p) => p.kind === 'live_entry' || p.kind === 'session_entry');
  if (!rawEntries.length)
    throw new Error('the recording has no live_entry or session_entry lines: record with --full');
  const msOf = (p) => {
    const ts = Number(p.fields?._ts);
    return Number.isFinite(ts) && ts > 0 ? ts : p.t;
  };
  const t0 = msOf(rawEntries[0]);
  const entries = rawEntries.map((p) => ({
    stream: p.kind === 'live_entry' ? 'live' : 'session',
    time: (msOf(p) - t0) / 1000,
    f: decodeFields(p.fields),
  }));
  // `t` is the recorder's clock and `_ts` the racing PC's, which may differ: lines that have no
  // `_ts` are placed by how long after the first entry the recorder saw them.
  const recv0 = rawEntries[0].t;
  const sessionEvents = parsed
    .filter((p) => p.kind === 'session_event')
    .map((p) => ({ time: (p.t - recv0) / 1000, payload: p.payload }));
  const notes = parsed
    .filter((p) => p.kind === 'note')
    .map((p) => ({ time: (p.t - recv0) / 1000, text: p.text }));
  return { entries, sessionEvents, notes, t0 };
}

/**
 * One sample per live entry: its fields, and the latest session-stream fields at that time.
 * Both streams are kept apart on purpose: they run at different rates (the 60/15 Hz invariant).
 */
export function buildSamples(entries) {
  const samples = [];
  let session = {};
  let sessionTime = null;
  for (const e of entries) {
    if (e.stream === 'session') {
      session = e.f;
      sessionTime = e.time;
    } else samples.push({ time: e.time, live: e.f, session, sessionTime });
  }
  if (!samples.length) throw new Error('the recording has no live entries');
  return samples;
}

/** The player's car index: from the live stream, else the session event. */
export function playerCarIdx(samples, sessionEvents = []) {
  for (const s of samples) if (Number.isInteger(s.live.PlayerCarIdx)) return s.live.PlayerCarIdx;
  for (const e of sessionEvents)
    if (Number.isInteger(e.payload?.player_car_idx)) return e.payload.player_car_idx;
  return null;
}

// ---------------------------------------------------------------- per-car series

const wrapDelta = (d) => (d < -0.5 ? d + 1 : d > 0.5 ? d - 1 : d);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Track length from the player's own Speed against its lap-distance rate: the median of
 * Speed / (d pct / dt) over samples at speed. Null when there is no Speed to calibrate from.
 */
export function estimateTrackLengthM(samples, carIdx, windowS = DEFAULTS.windowS) {
  const lengths = [];
  let j = 0;
  for (let i = 0; i < samples.length; i++) {
    const pct = num(samples[i].live.CarIdxLapDistPct?.[carIdx]);
    const speed = num(samples[i].live.Speed);
    while (j + 1 < i && samples[j + 1].time <= samples[i].time - windowS) j++;
    const pj = num(samples[j].live.CarIdxLapDistPct?.[carIdx]);
    const dt = samples[i].time - samples[j].time;
    if (pct === null || pj === null || speed === null || speed < 20 || dt < windowS * 0.5) continue;
    const rate = wrapDelta(pct - pj) / dt;
    if (rate > 0) lengths.push(speed / rate);
  }
  if (lengths.length < 20) return null;
  lengths.sort((a, b) => a - b);
  return lengths[Math.floor(lengths.length / 2)];
}

/**
 * One car's state over time from its CarIdx* entries alone. `speed` (m/s) is derived from lap
 * distance over `windowS`; null where it cannot be (not in the world, or too early).
 */
export function carSeries(samples, carIdx, trackM, windowS = DEFAULTS.windowS) {
  const series = [];
  let j = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const rawPct = num(s.live.CarIdxLapDistPct?.[carIdx]);
    const pct = rawPct !== null && rawPct >= 0 ? rawPct : null;
    const surface = num(s.live.CarIdxTrackSurface?.[carIdx]);
    const onPitRaw = s.session.CarIdxOnPitRoad?.[carIdx];
    const onPit = onPitRaw === undefined || onPitRaw === null ? null : Boolean(onPitRaw);
    const lapCompleted = num(s.session.CarIdxLapCompleted?.[carIdx]);
    while (j + 1 < i && series[j + 1].time <= s.time - windowS) j++;
    let speed = null;
    const prev = series[j];
    if (prev && pct !== null && prev.pct !== null && s.time - prev.time >= windowS * 0.5)
      speed = (wrapDelta(pct - prev.pct) / (s.time - prev.time)) * trackM;
    series.push({ time: s.time, pct, surface, onPit, lapCompleted, speed });
  }
  return series;
}

// ---------------------------------------------------------------- inferred view

/** The car is in its stall without having come through the approach to the pits. */
const arrivedByTeleport = (prev, s) =>
  s.surface === SURFACE.inPitStall &&
  prev !== undefined &&
  prev.surface !== SURFACE.inPitStall &&
  prev.surface !== SURFACE.approachingPits &&
  !prev.onPit;

/**
 * Incidents seen in one car's CarIdx series alone. An incident opens when a car that has been
 * moving stops on track for `stopMinS`, vanishes from the world, or turns up in its stall
 * without driving there. It closes when the car is moving on track again. Its outcome is
 * 'recovered' (no tow, no stall), 'pitted' (a stall with no tow) or 'towed' (it left the world
 * or arrived in the stall by itself); 'open' while it is still going on. The stall says how the
 * car arrived (`arrivedBy`: 'teleport' after a tow, 'drove'). The tow's wait and the repair
 * after it both happen in the stall, so the stall's end is all the CarIdx data shows of them;
 * `linkPitRepairs` adds a repair the car drove in for.
 */
export function inferIncidents(series, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const incidents = [];
  let cur = null;
  let lastMoving = null; // time of the last sample moving on track
  let stopSince = null; // start of the current stopped streak on track
  let movingSince = null;

  const stalled = (s) => s.surface === SURFACE.inPitStall;
  const onTrackish = (s) =>
    (s.surface === SURFACE.onTrack || s.surface === SURFACE.offTrack) && !s.onPit;

  for (const [k, s] of series.entries()) {
    const prev = series[k - 1];
    const moving = s.speed !== null && Math.abs(s.speed) > o.movingMps;
    const stopped = s.speed !== null && Math.abs(s.speed) < o.stoppedMps;

    if (!cur) {
      if (onTrackish(s) && moving) lastMoving = s.time;
      if (onTrackish(s) && stopped) {
        stopSince ??= s.time;
        if (lastMoving !== null && s.time - stopSince >= o.stopMinS) {
          cur = {
            contactAt: lastMoving,
            stoppedAt: stopSince,
            opened: 'stop',
            towed: null,
            stall: null,
            rejoinAt: null,
            outcome: 'open',
          };
          incidents.push(cur);
        }
      } else if (!stopped) stopSince = null;
      if (
        !cur &&
        s.surface === SURFACE.notInWorld &&
        lastMoving !== null &&
        s.time - lastMoving < 10
      ) {
        cur = {
          contactAt: lastMoving,
          stoppedAt: null,
          opened: 'vanish',
          towed: null,
          stall: null,
          rejoinAt: null,
          outcome: 'open',
        };
        incidents.push(cur);
      }
      // A tow puts the car in its stall at once, from the track: it never passes the
      // approach to the pits, which is where every stop it drives to goes through.
      if (!cur && arrivedByTeleport(prev, s) && lastMoving !== null) {
        cur = {
          contactAt: lastMoving,
          stoppedAt: null,
          opened: 'teleport',
          towed: { start: s.time, end: null },
          stall: null,
          rejoinAt: null,
          outcome: 'towed',
        };
        incidents.push(cur);
      }
      if (!cur) continue;
    }

    if (s.surface === SURFACE.notInWorld) {
      // Leaving the world from the stall ends the stall; otherwise it is the tow beginning.
      if (cur.stall) cur.stall.end ??= s.time;
      else {
        cur.towed ??= { start: s.time, end: null };
        cur.outcome = 'towed';
      }
      movingSince = null;
      continue;
    }
    // A tow that ends in the stall has no end the CarIdx data shows: the wait is in the stall.
    if (cur.towed && cur.towed.end === null && !cur.stall && !stalled(s)) cur.towed.end = s.time;

    if (stalled(s) || (s.onPit && stopped)) {
      if (!cur.stall) {
        const teleported = arrivedByTeleport(prev, s) || cur.towed !== null;
        if (teleported) {
          cur.towed ??= { start: s.time, end: null };
          cur.outcome = 'towed';
        }
        cur.stall = { start: s.time, end: null, arrivedBy: teleported ? 'teleport' : 'drove' };
      }
      if (cur.outcome === 'open') cur.outcome = 'pitted';
      movingSince = null;
      continue;
    }
    if (cur.stall && cur.stall.end === null) cur.stall.end = s.time;

    if (onTrackish(s) && moving) {
      movingSince ??= s.time;
      if (s.time - movingSince >= 2) {
        cur.rejoinAt = movingSince;
        if (cur.outcome === 'open') cur.outcome = 'recovered';
        cur = null;
        stopSince = null;
        lastMoving = s.time;
        movingSince = null;
      }
    } else movingSince = null;
  }
  return incidents;
}

/** When the car is next moving on track for 2 s at or after `from`, else null. */
function rejoinAfter(series, from, o) {
  let since = null;
  for (const s of series) {
    if (s.time < from) continue;
    const moving = s.speed !== null && Math.abs(s.speed) > o.movingMps;
    if ((s.surface === SURFACE.onTrack || s.surface === SURFACE.offTrack) && !s.onPit && moving) {
      since ??= s.time;
      if (s.time - since >= 2) return since;
    } else since = null;
  }
  return null;
}

/**
 * A car that is damaged but can drive recovers on track, then pits for the repair. Such an
 * incident has no stall of its own; the first dwell longer than a normal stop that starts within
 * `linkS` of its recovery, before the next incident, is its repair. The incident becomes
 * 'pitted' with the stall (arrived by driving), and its rejoin is the one after the stall.
 */
export function linkPitRepairs(series, incidents, dwells, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const claimed = new Set(incidents.filter((i) => i.stall).map((i) => i.stall.start));
  for (const [n, inc] of incidents.entries()) {
    if (inc.stall || inc.rejoinAt === null) continue;
    const next = incidents[n + 1]?.contactAt ?? Infinity;
    const dwell = dwells.find(
      (d) =>
        d.longDwell &&
        !claimed.has(d.start) &&
        d.start >= inc.rejoinAt &&
        d.start - inc.rejoinAt <= o.linkS &&
        d.start < next,
    );
    if (!dwell) continue;
    claimed.add(dwell.start);
    inc.recoveredAt = inc.rejoinAt;
    inc.stall = { start: dwell.start, end: dwell.end, arrivedBy: 'drove', linked: true };
    inc.outcome = 'pitted';
    inc.rejoinAt = dwell.end === null ? null : rejoinAfter(series, dwell.end, o);
  }
  return incidents;
}

/**
 * Every dwell in a pit stall, with whether it came after a tow in the same incident.
 * A repair the car drives in for is only visible here, as a dwell longer than a normal stop.
 */
export function stallDwells(series, incidents = [], opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const dwells = [];
  let cur = null;
  for (const s of series) {
    if (s.surface === SURFACE.inPitStall) cur ??= { start: s.time, end: null };
    else if (cur) {
      cur.end = s.time;
      dwells.push(cur);
      cur = null;
    }
  }
  if (cur) dwells.push(cur);
  return dwells.map((d) => {
    const end = d.end ?? series.at(-1).time;
    const duration = end - d.start;
    const afterTow = incidents.some((i) => i.towed && i.stall && i.stall.start === d.start);
    return { ...d, duration, afterTow, longDwell: duration > o.longDwellS };
  });
}

// ---------------------------------------------------------------- direct view

/**
 * The same incident from the player's own fields: the ground truth the inferred rules are
 * compared with. Needs the player in the car (PlayerCar*, Pit* and Speed in the stream).
 */
export function directIncidents(samples, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const incidents = [];
  const counts = (s) => [
    num(s.live.PlayerCarMyIncidentCount),
    num(s.live.PlayerCarTeamIncidentCount),
    num(s.live.PlayerCarDriverIncidentCount),
  ];
  const repairOf = (s) => num(s.session.PitRepairLeft);
  let prev = null;
  let cur = null;
  for (const s of samples) {
    const c = counts(s);
    // A second rise within a minute is the same incident (a chain of hits), not a new one.
    const rose = prev && c.some((v, i) => v !== null && prev[i] !== null && v > prev[i]);
    if (rose && (!cur || s.time - cur.contactAt > 60)) {
      cur = {
        contactAt: s.time,
        stoppedAt: null,
        towed: null,
        stall: null,
        repair: null,
        rejoinAt: null,
        repairPeak: null,
      };
      incidents.push(cur);
    }
    if (c.some((v) => v !== null)) prev = c;
    if (!cur) continue;

    const speed = num(s.live.Speed);
    if (cur.stoppedAt === null && speed !== null && speed < o.stoppedMps && s.time > cur.contactAt)
      cur.stoppedAt = s.time;

    const tow = num(s.live.PlayerCarTowTime);
    if (tow !== null && tow > 0) cur.towed ??= { start: s.time, end: null };
    else if (cur.towed && cur.towed.end === null && tow === 0) cur.towed.end = s.time;

    const left = repairOf(s);
    if (left !== null && left > (cur.repairPeak ?? 0)) cur.repairPeak = left;
    if (s.live.PlayerCarInPitStall === true) cur.stall ??= { start: s.time, end: null };
    else if (cur.stall && cur.stall.end === null && s.live.PlayerCarInPitStall === false)
      cur.stall.end = s.time;
    const inStall = s.live.PlayerCarInPitStall === true || s.live.PitstopActive === true;
    if (!cur.repair && inStall && left !== null && left > 0)
      cur.repair = { start: s.time, end: null, leftAtStart: left };
    else if (
      cur.repair &&
      cur.repair.end === null &&
      (left === 0 || (!inStall && s.live.OnPitRoad === false))
    )
      cur.repair.end = s.time;

    if (
      cur.stall?.end != null &&
      cur.rejoinAt === null &&
      s.live.OnPitRoad === false &&
      speed !== null &&
      speed > o.movingMps
    ) {
      cur.rejoinAt = s.time;
      cur = null; // closed
    }
  }
  return incidents;
}

/** Inferred minus direct, in seconds, for each phase time both views have. */
export function compareIncident(direct, inferred) {
  const pair = (name, d, i) => ({
    name,
    direct: d ?? null,
    inferred: i ?? null,
    lagS: d != null && i != null ? i - d : null,
  });
  return [
    pair('stopped', direct.stoppedAt, inferred.stoppedAt),
    pair('towStart', direct.towed?.start, inferred.towed?.start),
    // The tow's end and the repair's end happen in the stall: CarIdx shows only the car leaving it.
    pair('towEnd', direct.towed?.end, inferred.towed?.end),
    pair('stallIn', direct.stall?.start, inferred.stall?.start),
    pair(
      'repairStart',
      direct.repair?.start,
      inferred.stall?.arrivedBy === 'drove' ? inferred.stall.start : null,
    ),
    pair('repairEnd', direct.repair?.end, null),
    pair('stallOut', direct.stall?.end, inferred.stall?.end),
    pair('rejoin', direct.rejoinAt, inferred.rejoinAt),
  ];
}

/**
 * Pairs each direct incident with the inferred one that stopped nearest after it (up to
 * `matchAfterS`, since a tow is the driver's choice and the car can sit a while) or just before.
 */
export function matchIncidents(direct, inferred, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const used = new Set();
  return direct.map((d) => {
    let best = null;
    for (const [idx, i] of inferred.entries()) {
      if (used.has(idx)) continue;
      const after = (i.stoppedAt ?? i.towed?.start ?? i.contactAt) - d.contactAt;
      if (after < -o.matchBeforeS || after > o.matchAfterS) continue;
      const dist = Math.abs(after);
      if (!best || dist < best.dist) best = { idx, dist, i };
    }
    if (best) used.add(best.idx);
    return { direct: d, inferred: best?.i ?? null };
  });
}

// ---------------------------------------------------------------- counting variables

/**
 * Runs where a counting variable (PlayerCarTowTime, PitRepairLeft, PitOptRepairLeft) is above 0:
 * when it starts, how it moves, its unit and its precision. `points` is [{ time, value }].
 */
export function countdownRuns(points) {
  const runs = [];
  let run = null;
  let prevVal = null;
  for (const p of points) {
    if (p.value === null || p.value === undefined) continue;
    if (p.value > 0) {
      run ??= {
        start: p.time,
        end: p.time,
        startValue: p.value,
        endValue: p.value,
        peak: p.value,
        maxRise: 0,
        minStep: null,
        values: 0,
      };
      if (prevVal !== null && prevVal > 0) {
        const d = p.value - prevVal;
        if (d > run.maxRise) run.maxRise = d;
        if (d !== 0 && (run.minStep === null || Math.abs(d) < run.minStep))
          run.minStep = Math.abs(d);
      }
      run.end = p.time;
      run.endValue = p.value;
      if (p.value > run.peak) run.peak = p.value;
      run.values++;
    } else if (run) {
      run.zeroAt = p.time;
      runs.push(run);
      run = null;
    }
    prevVal = p.value;
  }
  if (run) runs.push(run);
  return runs.map((r) => ({
    ...r,
    perSecond: r.end > r.start ? (r.startValue - r.endValue) / (r.end - r.start) : null,
    countsDown: r.maxRise === 0 && r.end > r.start && r.endValue < r.startValue,
  }));
}

/** [{ time, value }] for one live or session field over the samples, one point per change. */
export function fieldPoints(samples, name, stream = 'live') {
  const out = [];
  let prev;
  for (const s of samples) {
    const v = num((stream === 'live' ? s.live : s.session)[name]);
    if (v !== prev) out.push({ time: s.time, value: v });
    prev = v;
  }
  return out;
}

// ---------------------------------------------------------------- anchors and timelines

/** The events the data itself marks, in time order. */
export function findAnchors(samples, carIdx, series) {
  const anchors = [];
  let prevCounts = null;
  let prevTow = 0;
  let prevRepair = 0;
  let prevOpt = 0;
  let prevOnTrack = null;
  let prevSurface = null;
  let prevStall = null;
  let prevPit = null;
  for (const [i, s] of samples.entries()) {
    const counts = [
      num(s.live.PlayerCarMyIncidentCount),
      num(s.live.PlayerCarTeamIncidentCount),
      num(s.live.PlayerCarDriverIncidentCount),
    ];
    if (
      prevCounts &&
      counts.some((v, k) => v !== null && prevCounts[k] !== null && v > prevCounts[k])
    )
      anchors.push({
        kind: 'incident_rise',
        time: s.time,
        detail: `${prevCounts.join('/')} → ${counts.join('/')}`,
      });
    if (counts.some((v) => v !== null)) prevCounts = counts;

    // A field the entry leaves out is unknown, not 0: the session stream drops some for seconds at a time.
    const tow = num(s.live.PlayerCarTowTime) ?? prevTow;
    if (tow > 0 && prevTow === 0)
      anchors.push({ kind: 'tow_start', time: s.time, detail: `PlayerCarTowTime ${tow}` });
    if (tow === 0 && prevTow > 0)
      anchors.push({ kind: 'tow_end', time: s.time, detail: 'PlayerCarTowTime 0' });
    prevTow = tow;

    const repair = num(s.session.PitRepairLeft) ?? prevRepair;
    if (repair > 0 && prevRepair === 0)
      anchors.push({ kind: 'repair_start', time: s.time, detail: `PitRepairLeft ${repair}` });
    if (repair === 0 && prevRepair > 0)
      anchors.push({ kind: 'repair_end', time: s.time, detail: 'PitRepairLeft 0' });
    prevRepair = repair;

    const onTrack = s.live.IsOnTrack;
    if (typeof onTrack === 'boolean') {
      if (prevOnTrack !== null && onTrack !== prevOnTrack)
        anchors.push({
          kind: onTrack ? 'in_car' : 'out_of_car',
          time: s.time,
          detail: `IsOnTrack ${onTrack}`,
        });
      prevOnTrack = onTrack;
    }

    const opt = num(s.session.PitOptRepairLeft) ?? prevOpt;
    if (opt === 0 && prevOpt > 0)
      anchors.push({ kind: 'opt_end', time: s.time, detail: 'PitOptRepairLeft 0' });
    prevOpt = opt;

    const stall = s.live.PlayerCarInPitStall;
    if (stall !== undefined && stall !== null && prevStall !== null && stall !== prevStall)
      anchors.push({
        kind: stall ? 'stall_in' : 'stall_out',
        time: s.time,
        detail: `PlayerCarInPitStall ${stall}`,
      });
    if (stall !== undefined && stall !== null) prevStall = stall;

    const surface = series[i]?.surface ?? null;
    if (surface !== null && prevSurface !== null && surface !== prevSurface)
      anchors.push({
        kind: 'surface_change',
        time: s.time,
        detail: `CarIdxTrackSurface[${carIdx}] ${prevSurface} → ${surface}`,
      });
    if (surface !== null) prevSurface = surface;

    const pit = series[i]?.onPit ?? null;
    if (pit !== null && prevPit !== null && pit !== prevPit)
      anchors.push({
        kind: pit ? 'pit_road_in' : 'pit_road_out',
        time: s.time,
        detail: `CarIdxOnPitRoad[${carIdx}] ${pit}`,
      });
    if (pit !== null) prevPit = pit;
  }
  return anchors;
}

const DIRECT_WATCH = [
  ['IsOnTrack', (s) => s.live.IsOnTrack],
  ['OnPitRoad', (s) => s.live.OnPitRoad],
  ['PlayerCarInPitStall', (s) => s.live.PlayerCarInPitStall],
  ['PitstopActive', (s) => s.live.PitstopActive],
  ['PlayerCarMyIncidentCount', (s) => s.live.PlayerCarMyIncidentCount],
  ['PlayerCarTeamIncidentCount', (s) => s.live.PlayerCarTeamIncidentCount],
  ['PlayerCarDriverIncidentCount', (s) => s.live.PlayerCarDriverIncidentCount],
  [
    'towing (PlayerCarTowTime > 0)',
    (s) => (num(s.live.PlayerCarTowTime) === null ? null : s.live.PlayerCarTowTime > 0),
  ],
  [
    'repair due (PitRepairLeft > 0)',
    (s) => (num(s.session.PitRepairLeft) === null ? null : s.session.PitRepairLeft > 0),
  ],
  [
    'optional repair due (PitOptRepairLeft > 0)',
    (s) => (num(s.session.PitOptRepairLeft) === null ? null : s.session.PitOptRepairLeft > 0),
  ],
];

/**
 * Changes of the watched variables in [from, to] seconds, in two columns: `direct` (the
 * player's fields) and `inferred` (the car's CarIdx* entries only).
 */
export function timeline(samples, series, from, to, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const rows = [];
  const watch = [
    ...DIRECT_WATCH.map(([name, get]) => ({
      column: 'direct',
      name,
      get: (_s, i) => get(samples[i]),
    })),
    { column: 'inferred', name: 'CarIdxTrackSurface', get: (_s, i) => series[i].surface },
    { column: 'inferred', name: 'CarIdxOnPitRoad', get: (_s, i) => series[i].onPit },
    {
      column: 'inferred',
      name: 'motion (derived)',
      get: (_s, i) => {
        const v = series[i].speed;
        return v === null
          ? null
          : Math.abs(v) > o.movingMps
            ? 'moving'
            : Math.abs(v) < o.stoppedMps
              ? 'stopped'
              : 'slow';
      },
    },
  ];
  for (const w of watch) {
    let prev;
    for (const [i, s] of series.entries()) {
      const v = w.get(s, i) ?? null; // a field the stream does not carry is not a change
      if (prev !== undefined && v !== prev && v !== null && s.time >= from && s.time <= to)
        rows.push({ time: s.time, column: w.column, variable: w.name, from: prev, to: v });
      if (v !== null) prev = v;
    }
  }
  return rows.sort((a, b) => a.time - b.time);
}

// ---------------------------------------------------------------- the report

/**
 * Stretches with no entry on either stream. The client publishes nothing while iRacing has no
 * live session for it (the driver in the lobby), so a car "in its stall" across one was not seen.
 */
export function entryGaps(entries, minS = 2) {
  const gaps = [];
  for (let i = 1; i < entries.length; i++) {
    const from = entries[i - 1].time;
    if (entries[i].time - from > minS) gaps.push({ from, to: entries[i].time });
  }
  return gaps;
}

/** Everything the report says about a recording, as plain data. */
export function analyse(recording, opts = {}) {
  const { entries, sessionEvents, notes } = recording;
  const samples = buildSamples(entries);
  const carIdx = opts.carIdx ?? playerCarIdx(samples, sessionEvents);
  if (carIdx === null)
    throw new Error('no car to analyse: the recording names no player car (pass --car)');
  const estimated = estimateTrackLengthM(samples, carIdx);
  const trackM = opts.trackM ?? estimated ?? DEFAULTS.fallbackTrackM;
  const series = carSeries(samples, carIdx, trackM, opts.windowS);
  const direct = directIncidents(samples, opts);
  const inferred = inferIncidents(series, opts);
  const gaps = entryGaps(entries, opts.gapMinS);
  const dwells = stallDwells(series, inferred, opts).map((d) => ({
    ...d,
    unseenS: gaps.reduce(
      (sum, g) => sum + Math.max(0, Math.min(g.to, d.end ?? Infinity) - Math.max(g.from, d.start)),
      0,
    ),
  }));
  linkPitRepairs(series, inferred, dwells, opts);
  const matched = matchIncidents(direct, inferred, opts);
  // A car that never stopped on track (it hit on pit road) is seen only as a long dwell.
  const o = { ...DEFAULTS, ...opts };
  for (const m of matched) {
    if (m.inferred) continue;
    const dwell = dwells.find(
      (d) =>
        d.longDwell &&
        !inferred.some((i) => i.stall?.start === d.start) &&
        d.start - m.direct.contactAt >= -o.matchBeforeS &&
        d.start - m.direct.contactAt <= o.linkS,
    );
    if (!dwell) continue;
    m.inferred = {
      contactAt: dwell.start,
      stoppedAt: null,
      opened: 'dwell',
      towed: null,
      stall: { start: dwell.start, end: dwell.end, arrivedBy: 'drove' },
      rejoinAt: dwell.end === null ? null : rejoinAfter(series, dwell.end, o),
      outcome: 'pitted',
    };
  }
  const anchors = findAnchors(samples, carIdx, series);
  const countdowns = {};
  for (const [name, stream] of [
    ['PlayerCarTowTime', 'live'],
    ['PitRepairLeft', 'session'],
    ['PitOptRepairLeft', 'session'],
  ]) {
    const points = fieldPoints(samples, name, stream);
    countdowns[name] = {
      runs: countdownRuns(points),
      negatives: points.filter((p) => p.value !== null && p.value < 0).length,
      seen: points.some((p) => p.value !== null),
    };
  }
  const timelines = anchors
    .filter(
      (a) => a.kind === 'incident_rise' || a.kind === 'tow_start' || a.kind === 'repair_start',
    )
    .map((a) => ({ anchor: a, rows: timeline(samples, series, a.time - 10, a.time + 60, opts) }));
  return {
    carIdx,
    durationS: samples.at(-1).time,
    trackM,
    trackMEstimated: opts.trackM == null && estimated !== null,
    hasDirectView: samples.some((s) => num(s.live.PlayerCarMyIncidentCount) !== null),
    anchors,
    incidents: matched.map((m) => ({
      direct: m.direct,
      inferred: m.inferred,
      comparison: m.inferred ? compareIncident(m.direct, m.inferred) : null,
    })),
    inferredOnly: inferred.filter((i) => !matched.some((m) => m.inferred === i)),
    stallDwells: dwells,
    gaps,
    countdowns,
    timelines,
    notes,
  };
}

const f1 = (v) =>
  v === null || v === undefined ? '–' : (Math.abs(v) < 0.05 ? 0 : Number(v)).toFixed(1);
/** A value as the game gave it, without float noise from subtracting two of them. */
const clean = (v) => (v === null || v === undefined ? '–' : Number(Number(v).toPrecision(6)));

/** The analysis as markdown. */
export function renderMarkdown(r, title = 'Scenario report') {
  const L = [];
  L.push(`# ${title}`, '');
  L.push(
    `Car ${r.carIdx}, ${f1(r.durationS)} s recorded. Track length ${Math.round(r.trackM)} m (${r.trackMEstimated ? "estimated from the player's Speed" : 'given or assumed'}).`,
  );
  if (!r.hasDirectView)
    L.push(
      '',
      '**No direct view**: the recording has no PlayerCar* incident counts, so only the inferred rules ran.',
    );
  L.push('', '## Anchors', '', '| Time (s) | Event | Detail |', '| --- | --- | --- |');
  for (const a of r.anchors) L.push(`| ${f1(a.time)} | ${a.kind} | ${a.detail} |`);

  L.push('', '## Incidents: direct against inferred', '');
  if (!r.incidents.length) L.push('No direct incident (no incident-count rise).');
  for (const [n, inc] of r.incidents.entries()) {
    L.push(`### Incident ${n + 1} (direct contact at ${f1(inc.direct.contactAt)} s)`, '');
    if (!inc.comparison) L.push('The inferred rules saw nothing for this one.', '');
    else {
      L.push(
        `Inferred outcome: **${inc.inferred.outcome}**, opened by ${inc.inferred.opened}${inc.inferred.stall ? `, stall reached by ${inc.inferred.stall.arrivedBy === 'drove' ? 'driving' : 'a tow'}${inc.inferred.stall.linked ? ` (a long dwell after recovering at ${f1(inc.inferred.recoveredAt)} s)` : ''}` : ''}.`,
        '',
        '| Phase | Direct (s) | Inferred (s) | Lag (s) |',
        '| --- | --- | --- | --- |',
      );
      for (const c of inc.comparison)
        L.push(`| ${c.name} | ${f1(c.direct)} | ${f1(c.inferred)} | ${f1(c.lagS)} |`);
      L.push('');
    }
    if (inc.direct.repairPeak !== null)
      L.push(`Repair time peak shown: ${inc.direct.repairPeak} s.`, '');
  }
  if (r.inferredOnly.length) {
    L.push(
      '### Inferred incidents with no direct counterpart',
      '',
      '| Stopped (s) | Outcome | Opened by | Tow | Stall |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const i of r.inferredOnly)
      L.push(
        `| ${f1(i.stoppedAt ?? i.contactAt)} | ${i.outcome} | ${i.opened} | ${i.towed ? `${f1(i.towed.start)}–${f1(i.towed.end)}` : '–'} | ${i.stall ? `${f1(i.stall.start)}–${f1(i.stall.end)} (${i.stall.arrivedBy})` : '–'} |`,
      );
    L.push('');
  }

  L.push(
    '## Stall dwells',
    '',
    '| Start (s) | Duration (s) | Of it, no entries (s) | After a tow | Longer than a normal stop |',
    '| --- | --- | --- | --- | --- |',
  );
  for (const d of r.stallDwells)
    L.push(
      `| ${f1(d.start)} | ${f1(d.duration)} | ${f1(d.unseenS)} | ${d.afterTow ? 'yes' : 'no'} | ${d.longDwell ? 'yes' : 'no'} |`,
    );
  if (r.gaps.length) {
    L.push(
      '',
      '## Gaps with no entries on either stream',
      '',
      '| From (s) | To (s) | Length (s) |',
      '| --- | --- | --- |',
    );
    for (const g of r.gaps) L.push(`| ${f1(g.from)} | ${f1(g.to)} | ${f1(g.to - g.from)} |`);
  }

  L.push('', '## Counting variables', '');
  for (const [name, c] of Object.entries(r.countdowns)) {
    const state = !c.seen ? 'not in the recording.' : c.runs.length ? '' : 'never above 0.';
    L.push(`**${name}**: ${state}${c.negatives ? ` ${c.negatives} negative value(s).` : ''}`);
    for (const run of c.runs)
      L.push(
        `- from ${f1(run.start)} s at ${run.startValue} to ${run.endValue} at ${f1(run.end)} s; counts down: ${run.countsDown ? 'yes' : 'no'}; rate ${run.perSecond === null ? '–' : run.perSecond.toFixed(3)} per second; peak ${run.peak}; largest rise ${clean(run.maxRise)}; smallest step ${clean(run.minStep)}`,
      );
    L.push('');
  }

  for (const t of r.timelines) {
    L.push(
      `## Timeline around ${t.anchor.kind} at ${f1(t.anchor.time)} s`,
      '',
      '| Time (s) | Column | Variable | From | To |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const row of t.rows)
      L.push(
        `| ${f1(row.time - t.anchor.time)} | ${row.column} | ${row.variable} | ${row.from} | ${row.to} |`,
      );
    L.push('');
  }
  if (r.notes.length) {
    L.push('## Notes typed during the run', '');
    for (const n of r.notes) L.push(`- ${f1(n.time)} s: ${n.text}`);
  }
  return `${L.join('\n')}\n`;
}

// ---------------------------------------------------------------- fixtures and the .ibt

/** The entries with only the named fields. A field an entry lacks stays lacking (the driver out of the car). */
export function keepFields(lines, allowed) {
  return lines.map((p) => {
    if (p.kind !== 'live_entry' && p.kind !== 'session_entry') return p;
    return {
      ...p,
      fields: Object.fromEntries(Object.entries(p.fields).filter(([k]) => allowed.has(k))),
    };
  });
}

/**
 * A recording made safe to commit: the driver's name, team and iRacing id, and the client's id, are
 * replaced (the other drivers are the game's AI). Everything telemetry stays as recorded.
 */
export function anonymiseRecording(lines) {
  const CLIENT = 'fixture-client';
  return lines.map((p) => {
    if (p.kind === 'live_entry' || p.kind === 'session_entry') {
      return '_client' in p.fields ? { ...p, fields: { ...p.fields, _client: CLIENT } } : p;
    }
    if (p.kind === 'connection') return { ...p, payload: { ...p.payload, client_id: CLIENT } };
    if (p.kind !== 'session_event') return p;
    const drivers = p.payload.drivers?.map((d) => {
      const { abbrev_name: _abbrev, ...rest } = d;
      return {
        ...rest,
        user_name: `Driver ${d.car_idx}`,
        team_name: `Driver ${d.car_idx}`,
        user_id: 1000 + d.car_idx,
      };
    });
    return { ...p, payload: { ...p.payload, client_id: CLIENT, drivers } };
  });
}

const positive = (v) => v !== undefined && v !== '' && Number(v) > 0;
const at = (json, i) => {
  try {
    return JSON.parse(json)?.[i];
  } catch {
    return undefined;
  }
};
/** What an entry says about the state of the player's incident, not its continuous values. */
function stateOf(p, carIdx) {
  const f = p.fields;
  return JSON.stringify(
    p.kind === 'live_entry'
      ? [
          'Speed' in f,
          f.IsOnTrack,
          f.OnPitRoad,
          f.PlayerCarInPitStall,
          f.PitstopActive,
          f.PlayerCarMyIncidentCount,
          f.PlayerCarTeamIncidentCount,
          f.PlayerCarDriverIncidentCount,
          positive(f.PlayerCarTowTime),
          at(f.CarIdxTrackSurface, carIdx),
          f.SessionState,
        ]
      : [
          'PitRepairLeft' in f,
          positive(f.PitRepairLeft),
          positive(f.PitOptRepairLeft),
          at(f.CarIdxOnPitRoad, carIdx),
        ],
  );
}

/**
 * Drops entries where nothing changes: full rate within `aroundS` of any change of state (the
 * car's flags, surface, the counters starting or ending, fields appearing or going), otherwise at
 * most one entry per `everyS` per stream. Only the player's car counts as a change: the other cars
 * move all the time. The entries keep their `_ts`, so the timing stays real.
 */
export function thinRecording(lines, { aroundS = 1.5, everyS = 2 } = {}) {
  const carIdx = Number(
    lines.find((p) => p.kind === 'live_entry' && p.fields.PlayerCarIdx !== undefined)?.fields
      .PlayerCarIdx ?? 0,
  );
  const msOf = (p) => (Number(p.fields?._ts) > 0 ? Number(p.fields._ts) : p.t);
  const isEntry = (p) => p.kind === 'live_entry' || p.kind === 'session_entry';
  const changes = [];
  const last = new Map();
  for (const p of lines) {
    if (!isEntry(p)) continue;
    const state = stateOf(p, carIdx);
    if (last.has(p.kind) && last.get(p.kind) !== state) changes.push(msOf(p));
    last.set(p.kind, state);
  }
  const keptAt = new Map();
  // The client repeats the session info (the driver list) on every update; keep it when it changes.
  let lastInfo = null;
  return lines.filter((p) => {
    if (p.kind === 'session_event') {
      const info = JSON.stringify({ ...p.payload, ts: 0, wall_clock_time: 0 });
      if (info === lastInfo) return false;
      lastInfo = info;
      return true;
    }
    if (!isEntry(p)) return true;
    const ms = msOf(p);
    const near = changes.some((c) => Math.abs(c - ms) <= aroundS * 1000);
    const prev = keptAt.get(p.kind);
    if (near || prev === undefined || ms - prev >= everyS * 1000) {
      keptAt.set(p.kind, ms);
      return true;
    }
    return false;
  });
}

/**
 * The lines of a recording inside [fromS, toS] (seconds from its first entry), for a fixture:
 * the session and connection events at or before the window's end come along, so a replay
 * has its driver list. Lines stay as recorded.
 */
export function trimRecording(lines, fromS, toS) {
  const parsed = lines
    .map((l) => (typeof l === 'string' ? (l.trim() ? JSON.parse(l) : null) : l))
    .filter(Boolean);
  const first = parsed.find((p) => p.kind === 'live_entry' || p.kind === 'session_entry');
  if (!first) throw new Error('the recording has no entries to trim');
  const msOf = (p) => (Number(p.fields?._ts) > 0 ? Number(p.fields._ts) : p.t);
  const t0 = msOf(first);
  const out = [];
  let lastSessionEvent = null;
  for (const p of parsed) {
    const isEntry = p.kind === 'live_entry' || p.kind === 'session_entry';
    const time = isEntry ? (msOf(p) - t0) / 1000 : (p.t - first.t) / 1000; // see readRecording
    if (p.kind === 'session_event' || p.kind === 'connection') {
      if (time < fromS) {
        if (p.kind === 'session_event') lastSessionEvent = p;
        continue;
      }
      if (time <= toS) out.push(p);
      continue;
    }
    if (isEntry && time >= fromS && time <= toS) out.push(p);
  }
  return lastSessionEvent ? [{ ...lastSessionEvent, snapshot: true }, ...out] : out;
}

/** Counting-variable runs from an `ibt-extract` changes.csv (record,SessionTime,variable,from,to). */
export function ibtCountdowns(
  csvText,
  variables = ['PlayerCarTowTime', 'PitRepairLeft', 'PitOptRepairLeft'],
) {
  const rows = csvText
    .split('\n')
    .slice(1)
    .filter(Boolean)
    .map((l) => l.split(','));
  const out = {};
  for (const v of variables) {
    const points = rows
      .filter((r) => r[2] === v)
      .map((r) => ({ time: Number(r[1]), value: r[4] === '' ? null : Number(r[4]) }));
    out[v] = countdownRuns(points);
  }
  return out;
}
