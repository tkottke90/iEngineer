// The race's actuals (Docs/Specs/schedule-actuals.md §1): what happened in the linked Race session to the schedule's
// car, worked out from the session's own records. Pure, so the server, and later the forecast, share one reading of
// them. Times are ISO strings, as they travel.

/** A stint as the session recorded it. `laps` counts the laps completed in it so far. */
export interface ActualsStintInput {
  no: number;
  driverId: string | null;
  startedAt: string;
  endedAt: string | null;
  laps: number;
}

/** Who was in the car, from when until when. */
export interface ActualsOccupancyInput {
  driverId: string | null;
  driverName: string | null;
  startedAt: string;
  endedAt: string | null;
}

/** A pit stop, open while `exitedAt` is null. Repair times are the game's, at entry; null when nobody reported them. */
export interface ActualsStopInput {
  lap: number | null;
  enteredAt: string;
  exitedAt: string | null;
  durationS: number | null;
  repairLeftS: number | null;
  optRepairLeftS: number | null;
}

/** A tow: `confirmed` from the game's tow time (`hero:tow`), else inferred from the car leaving the world. */
export interface ActualsTowInput {
  startedAt: string;
  endedAt: string | null;
  confirmed: boolean;
}

/** The car's trouble statuses (`CarStatusTracker`), as intervals: open while `endedAt` is null. */
export const TROUBLE_STATUSES = ['slow', 'off_track', 'stopped', 'towing'] as const;
export type TroubleStatus = (typeof TROUBLE_STATUSES)[number];

export interface ActualsTroubleInput {
  status: TroubleStatus;
  startedAt: string;
  endedAt: string | null;
}

export interface ActualsInput {
  /** The Race session, or null before there is one. */
  sessionKey: string | null;
  stints: readonly ActualsStintInput[];
  occupancy: readonly ActualsOccupancyInput[];
  stops: readonly ActualsStopInput[];
  tows: readonly ActualsTowInput[];
  /** When the car was sampled, in order: holes in it are telemetry gaps. */
  samples: readonly string[];
  lapsByDriver: readonly { driverId: string | null; driverName: string | null; laps: number }[];
  /** A stop longer than this, or with more repair time than this, is a repair (RT2, RT3). */
  repairThresholdS: number;
  /** The schedule's members by their iRacing id. */
  members: Readonly<Record<string, { userId: number; name: string }>>;
  /** While the session is live: who is in the car, and the stop under way. */
  live: {
    driverId: string | null;
    inPit: {
      enteredAt: string;
      /** The game's repair time left now: what the panel shows, and when the car is expected back. */
      repairLeftS: number | null;
      /** `repairLeftS` is an estimate counted down from the last reading: the game is not reporting it (the driver left the car). */
      repairEstimated?: boolean;
      /** The most repair time the game showed during this stop: what classes it as a repair (RT3). */
      repairPeakS?: number | null;
    } | null;
    /** The stop the session recorded last, which may not be written yet: it fills the gap at a pit exit. */
    lastStop?: ActualsStopInput | null;
  } | null;
  now: string;
  /** Hand corrections, laid over what telemetry recorded (Docs/Specs/schedule-corrections.md §1). */
  corrections?: readonly ActualsCorrectionInput[];
  /** Each slot's planned spotter (user id): the actual one unless corrected (T5). */
  plannedSpotters?: Readonly<Record<number, number>>;
  /** Members' names by user id, for a corrected driver or spotter. */
  membersById?: Readonly<Record<number, string>>;
  /** When the car's incident count rose (Docs/Specs/schedule-off-plan.md §1): only a member's own car reports it. */
  incidentCounts?: readonly { ts: string }[];
  /** The car's slow, off-track, stopped and towing running. */
  troubles?: readonly ActualsTroubleInput[];
  /** When the car completed each lap, for how far into its stint an incident came. */
  lapCompletions?: readonly string[];
}

export const CORRECTION_TARGETS = ['stint', 'stop', 'period'] as const;
export type CorrectionTarget = (typeof CORRECTION_TARGETS)[number];
export const CORRECTION_FIELDS = [
  'driver',
  'start',
  'end',
  'slot',
  'spotter',
  'kind',
  'repair',
] as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[number];

/** The target each field corrects (Docs/Specs/schedule-corrections.md §1). */
export const CORRECTION_TARGET_OF: Readonly<Record<CorrectionField, CorrectionTarget>> = {
  driver: 'stint',
  start: 'stint',
  end: 'stint',
  slot: 'stint',
  spotter: 'period',
  kind: 'stop',
  repair: 'stop',
};

/** Which recorded value a correction is on: the body of `DELETE /schedules/:id/corrections`. */
export interface ScheduleCorrectionKey {
  target: CorrectionTarget;
  key: string;
  field: CorrectionField;
}

/** A correction's change log target, `stint:7:driver` or `stop:<entry time>:kind`. */
export function correctionTarget(c: ScheduleCorrectionKey): string {
  return `${c.target}:${c.key}:${c.field}`;
}

/** A correction's change log target read back (the key may hold colons: a stop's is a time); null for any other. */
export function parseCorrectionTarget(target: string | null): ScheduleCorrectionKey | null {
  const match = /^(stint|stop|period):(.+):([a-z]+)$/.exec(target ?? '');
  if (!match) return null;
  const field = match[3] as CorrectionField;
  if (!CORRECTION_FIELDS.includes(field)) return null;
  return { target: match[1] as CorrectionTarget, key: match[2]!, field };
}

/** The body of `PUT /schedules/:id/corrections`: the value that replaces what telemetry recorded. */
export interface ScheduleCorrectionRequest extends ScheduleCorrectionKey {
  value: unknown;
}

/**
 * One hand correction: a stint by its number, a stop by its entry time, a period's spotter by its first stint's
 * number. `value` is a member's user id (driver, spotter), an ISO time (start, end), a slot number, a stop kind, or
 * `false` (repair: not one).
 */
export interface ActualsCorrectionInput {
  target: CorrectionTarget;
  key: string;
  field: CorrectionField;
  value: unknown;
  /** Who made it, by name, and when. */
  by: string;
  at: string;
}

/** A value set by hand: who and when. */
export interface ManualMark {
  by: string;
  at: string;
}

/** A driver: a member, or someone else by their iRacing name. */
export interface ActualDriver {
  userId: number | null;
  name: string;
}

/** One running period (T13), and the slot it fills (T12). */
export interface ActualPeriod {
  slotNo: number;
  driver: ActualDriver | null;
  startedAt: string;
  endedAt: string | null;
  laps: number;
  stintNos: number[];
  running: boolean;
  /** Telemetry went missing during it (T9), so it may need correcting by hand. */
  affectedByGap: boolean;
  /** Who spotted: the planned spotter unless corrected (T5). */
  spotter: { driver: ActualDriver | null; manual: ManualMark | null };
  /** The driver and slot, where they were set by hand. */
  manual: { driver?: ManualMark; slot?: ManualMark };
  /** Its stints, with their times as corrected. */
  stints: {
    no: number;
    startedAt: string;
    endedAt: string | null;
    manual: { start?: ManualMark; end?: ManualMark };
  }[];
}

export const ACTUAL_STOP_KINDS = ['ordinary', 'driver_change', 'repair', 'tow'] as const;
export type ActualStopKind = (typeof ACTUAL_STOP_KINDS)[number];

export interface ActualStop {
  lap: number | null;
  enteredAt: string;
  exitedAt: string | null;
  /** So far, for a stop under way. */
  durationS: number;
  kind: ActualStopKind;
  /** A repair (RT2–RT5), also on a driver change that was one: confirmed when the game reported repair time. */
  repair: {
    certainty: 'confirmed' | 'probable';
    leftS: number | null;
    optLeftS: number | null;
    /** `leftS` is an estimate counted down from the game's last repair time, not a reading. Set only when true. */
    estimated?: boolean;
  } | null;
  change: { from: ActualDriver | null; to: ActualDriver | null } | null;
  /** Its kind was set, or its repair cleared, by hand (RT8). */
  manual: ManualMark | null;
}

/**
 * An incident (A6a, A7; Docs/Specs/schedule-off-plan.md §1): contact, a tow or a repair, with the trouble, tow and
 * repair stop that followed within 10 minutes. It runs until the car is back at race pace.
 */
export interface ActualIncident {
  startedAt: string;
  /** Null while running. */
  endedAt: string | null;
  /** Its time cost: so far, while running (A6b). */
  costS: number;
  trigger: 'contact' | 'tow' | 'repair';
  /** The stint it came in, and how far into it. */
  stint: { no: number; minutesIn: number; lap: number | null } | null;
  tow: { durationS: number; confirmed: boolean } | null;
  repair: {
    stopEnteredAt: string;
    durationS: number;
    leftS: number | null;
    /** `leftS` is an estimate (see `ActualStop.repair`). Set only when true. */
    estimated?: boolean;
  } | null;
  /** While running: when the game's repair time left says the car is back. */
  expectedBackAt: string | null;
}

export interface ActualGap {
  from: string;
  to: string;
  durationS: number;
}

/** `GET /schedules/:id/actuals` (Docs/Specs/schedule-actuals.md §2). */
export interface ScheduleActuals {
  session: string | null;
  /** While the session is live; `unconfirmed` when nobody is known to be in the car (T2). */
  currentDriver: ActualDriver | 'unconfirmed' | null;
  periods: ActualPeriod[];
  stops: ActualStop[];
  incidents: ActualIncident[];
  gaps: ActualGap[];
  lapsByDriver: { driver: ActualDriver; laps: number }[];
}

/** No Race session yet. */
export const NO_ACTUALS: ScheduleActuals = {
  session: null,
  currentDriver: null,
  periods: [],
  stops: [],
  incidents: [],
  gaps: [],
  lapsByDriver: [],
};

/** Two samples further apart than this, while the session ran, are a telemetry gap. */
export const GAP_S = 30;
/** How long after a tow ends a stop still counts as its repair. */
/** A rise in the incident count is contact when the car runs into trouble within this long (A6a, fixed by design). */
const CONTACT_WINDOW_S = 10;
/** Evidence this soon after an incident's last is part of it: the tow, the drive back, the repair stop. */
const JOIN_S = 600;
/** A stint ending this close to a repair stop's entry ended at that stop. */
const HOLD_ENTRY_S = 10;
/** How long after a repair stop's exit its period is held running, waiting for the next stint's record. */
const HOLD_EXIT_S = 60;

/** A stop the same driver drives out of carries their period on (T13). */
const carriesPeriodOn = (kind: ActualStopKind | undefined) => kind === 'repair' || kind === 'tow';

const ms = (iso: string) => Date.parse(iso);
const seconds = (from: string, to: string) => Math.max(0, (ms(to) - ms(from)) / 1000);

/** Entry times this close are one stop: a car cannot leave the pits and be back within it. */
export const SAME_STOP_S = 60;

/**
 * Whether two entry times are the same stop. A stop under way takes its entry from the pit event and its finished record
 * from the telemetry frame, so they differ by a little.
 */
export const sameStop = (a: string, b: string): boolean =>
  Math.abs(Date.parse(a) - Date.parse(b)) <= SAME_STOP_S * 1000;

export function actualsOf(input: ActualsInput): ScheduleActuals {
  if (input.sessionKey === null) return NO_ACTUALS;
  const corrections = input.corrections ?? [];
  const correction = (target: CorrectionTarget, key: string, field: CorrectionField) =>
    target === 'stop'
      ? corrections
          .filter((c) => c.target === target && c.field === field && sameStop(c.key, key))
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
      : corrections.find((c) => c.target === target && c.key === key && c.field === field);
  const markOf = (c: ActualsCorrectionInput | undefined): ManualMark | undefined =>
    c && { by: c.by, at: c.at };
  const membersById = input.membersById ?? {};
  // A corrected driver is a member: by their iRacing id when they have one, else by user id (`user:<id>`).
  const iracingOf = new Map(Object.entries(input.members).map(([id, m]) => [m.userId, id]));
  const driverKeyOf = (userId: number) => iracingOf.get(userId) ?? `user:${userId}`;
  const memberDriver = (userId: number | null | undefined): ActualDriver | null =>
    userId === null || userId === undefined
      ? null
      : { userId, name: membersById[userId] ?? 'Someone' };
  const names = new Map<string, string>();
  for (const o of input.occupancy)
    if (o.driverId && o.driverName) names.set(o.driverId, o.driverName);
  for (const l of input.lapsByDriver)
    if (l.driverId && l.driverName) names.set(l.driverId, l.driverName);
  const driverOf = (id: string | null): ActualDriver | null => {
    if (id === null) return null;
    if (id.startsWith('user:')) return memberDriver(Number(id.slice(5)));
    const member = input.members[id];
    if (member) return { userId: member.userId, name: member.name };
    const name = names.get(id) ?? (id.startsWith('name:') ? id.slice(5) : null);
    return { userId: null, name: name ?? 'Unknown driver' };
  };
  const occupantAt = (t: number): string | null => {
    let found: ActualsOccupancyInput | null = null;
    for (const o of input.occupancy) {
      if (ms(o.startedAt) <= t && (o.endedAt === null || ms(o.endedAt) > t)) {
        if (!found || ms(o.startedAt) > ms(found.startedAt)) found = o;
      }
    }
    return found?.driverId ?? null;
  };

  /** A towed car waits in its stall, which is a pit stop: one that meets a tow (RT11). */
  const overlapsTow = (enteredAt: string, exitedAt: string | null) =>
    input.tows.some(
      (t) =>
        ms(t.startedAt) <= ms(exitedAt ?? input.now) && ms(enteredAt) <= ms(t.endedAt ?? input.now),
    );

  /** A stop's kind set, or its repair cleared, by hand (RT8): overrides detection. */
  const correctedStop = (stop: ActualStop): ActualStop => {
    const kind = correction('stop', stop.enteredAt, 'kind');
    const cleared = correction('stop', stop.enteredAt, 'repair');
    if (!kind && !cleared) return stop;
    const out = { ...stop };
    if (cleared?.value === true) {
      // Said to be a repair: confirmed, and a driver change stays one.
      out.repair = { ...(out.repair ?? { leftS: null, optLeftS: null }), certainty: 'confirmed' };
      if (out.kind === 'ordinary' || out.kind === 'tow') out.kind = 'repair';
    } else if (cleared) {
      out.repair = null;
      if (out.kind === 'repair')
        out.kind = overlapsTow(stop.enteredAt, stop.exitedAt) ? 'tow' : 'ordinary';
    }
    if (kind) {
      out.kind = kind.value as ActualStopKind;
      if (out.kind === 'repair' && !out.repair) {
        out.repair = { certainty: 'confirmed', leftS: null, optLeftS: null };
      }
      if (out.kind !== 'driver_change') out.change = null;
      if (out.kind === 'tow' || out.kind === 'ordinary') out.repair = null;
    }
    const latest = [kind, cleared]
      .filter((c): c is ActualsCorrectionInput => c !== undefined)
      .sort((a, b) => ms(b.at) - ms(a.at))[0];
    out.manual = markOf(latest)!;
    return out;
  };

  const justRecorded = input.live?.lastStop;
  const recorded =
    justRecorded && !input.stops.some((s) => sameStop(s.enteredAt, justRecorded.enteredAt))
      ? [...input.stops, justRecorded]
      : input.stops;
  const stops = [...recorded]
    .sort((a, b) => ms(a.enteredAt) - ms(b.enteredAt))
    .map((s): ActualStop => {
      const open = s.exitedAt === null;
      const livePit =
        open && input.live?.inPit && sameStop(input.live.inPit.enteredAt, s.enteredAt)
          ? input.live.inPit
          : null;
      const repairLeftS = livePit?.repairLeftS ?? s.repairLeftS;
      // The time left counts down during the repair; the most the game showed classes the stop (RT3).
      const repairPeakS = livePit ? (livePit.repairPeakS ?? livePit.repairLeftS) : s.repairLeftS;
      const durationS = open ? seconds(s.enteredAt, input.now) : (s.durationS ?? 0);
      const towed = overlapsTow(s.enteredAt, s.exitedAt);
      // The game reported no repair time all stay: a long stop in a tow is the tow wait, not a repair (RT11).
      const repaired =
        (durationS > input.repairThresholdS && !(towed && repairPeakS === 0)) ||
        (repairPeakS ?? 0) > input.repairThresholdS;
      const repair = repaired
        ? {
            certainty: (repairPeakS ?? 0) > 0 ? ('confirmed' as const) : ('probable' as const),
            leftS: repairLeftS,
            optLeftS: s.optRepairLeftS,
            ...(livePit?.repairEstimated ? { estimated: true } : {}),
          }
        : null;
      // The occupant changes at the exit (the session YAML lags a swap, so the tracker places it there).
      const before = occupantAt(ms(s.enteredAt) - 1);
      const after = open ? null : occupantAt(ms(s.exitedAt!) + 1);
      const changed = !open && after !== null && after !== before;
      const detected: ActualStop = {
        lap: s.lap,
        enteredAt: s.enteredAt,
        exitedAt: s.exitedAt,
        durationS,
        kind: changed ? 'driver_change' : repair ? 'repair' : towed ? 'tow' : 'ordinary',
        repair,
        change: changed ? { from: driverOf(before), to: driverOf(after) } : null,
        manual: null,
      };
      return correctedStop(detected);
    });
  // A stop under way that the session has not recorded yet (it records a stop at its exit).
  const inPit = input.live?.inPit;
  if (inPit && !stops.some((s) => sameStop(s.enteredAt, inPit.enteredAt))) {
    const durationS = seconds(inPit.enteredAt, input.now);
    const repairPeakS = inPit.repairPeakS ?? inPit.repairLeftS;
    const towed = overlapsTow(inPit.enteredAt, null);
    const repaired =
      (durationS > input.repairThresholdS && !(towed && repairPeakS === 0)) ||
      (repairPeakS ?? 0) > input.repairThresholdS;
    // Corrected like any other: a person may answer while the car is still in the pits.
    const underWay: ActualStop = {
      lap: null,
      enteredAt: inPit.enteredAt,
      exitedAt: null,
      durationS,
      kind: repaired ? 'repair' : towed ? 'tow' : 'ordinary',
      repair: repaired
        ? {
            certainty: (repairPeakS ?? 0) > 0 ? 'confirmed' : 'probable',
            leftS: inPit.repairLeftS,
            optLeftS: null,
            ...(inPit.repairEstimated ? { estimated: true } : {}),
          }
        : null,
      change: null,
      manual: null,
    };
    stops.push(correctedStop(underWay));
  }

  const gaps: ActualGap[] = [];
  for (let i = 1; i < input.samples.length; i++) {
    const durationS = seconds(input.samples[i - 1], input.samples[i]);
    if (durationS > GAP_S)
      gaps.push({ from: input.samples[i - 1], to: input.samples[i], durationS });
  }

  // Hand corrections to a stint's driver and times (T6) replace what telemetry recorded.
  const stints = [...input.stints]
    .sort((a, b) => a.no - b.no)
    .map((st): ActualsStintInput => {
      const key = String(st.no);
      const driver = correction('stint', key, 'driver');
      const start = correction('stint', key, 'start');
      const end = correction('stint', key, 'end');
      return {
        ...st,
        driverId: driver ? driverKeyOf(Number(driver.value)) : st.driverId,
        startedAt: start ? String(start.value) : st.startedAt,
        endedAt: end ? String(end.value) : st.endedAt,
      };
    });
  const slotOf = (st: ActualsStintInput) => correction('stint', String(st.no), 'slot');

  // Running periods: stints joined across a repair stop that the same driver drives out of (T13); a stint moved to a
  // slot by hand (T14) always opens one.
  const stopBetween = (a: ActualsStintInput, b: ActualsStintInput) =>
    stops.find((s) => ms(s.enteredAt) >= ms(a.startedAt) && ms(s.enteredAt) <= ms(b.startedAt));
  const groups: ActualsStintInput[][] = [];
  for (const stint of stints) {
    const last = groups[groups.length - 1];
    const prev = last?.[last.length - 1];
    const stop = prev ? stopBetween(prev, stint) : undefined;
    const carriesOn =
      prev !== undefined &&
      carriesPeriodOn(stop?.kind) &&
      prev.driverId !== null &&
      prev.driverId === stint.driverId;
    if (carriesOn && !slotOf(stint)) last.push(stint);
    else groups.push([stint]);
  }
  // Slots: a period moved by hand takes its slot; the others take the remaining slots in order, so one correction
  // never renumbers the rest.
  const manualSlot = groups.map((group) => {
    const c = slotOf(group[0]);
    return c ? Number(c.value) : null;
  });
  const taken = new Set<number>();
  const slotNos = manualSlot.map((n) => (n !== null && !taken.has(n) ? (taken.add(n), n) : null));
  let next = 1;
  const numbered = slotNos.map((n) => {
    if (n !== null) return n;
    while (taken.has(next)) next++;
    taken.add(next);
    return next;
  });
  const periods = groups.map((group, i): ActualPeriod => {
    const first = group[0];
    const final = group[group.length - 1];
    const start = ms(first.startedAt);
    const end = final.endedAt === null ? ms(input.now) : ms(final.endedAt);
    const slotNo = numbered[i];
    const spotterFix = correction('period', String(first.no), 'spotter');
    const driverFix = correction('stint', String(first.no), 'driver');
    return {
      slotNo,
      driver: driverOf(first.driverId),
      startedAt: first.startedAt,
      endedAt: final.endedAt,
      laps: group.reduce((sum, s) => sum + s.laps, 0),
      stintNos: group.map((s) => s.no),
      running: final.endedAt === null,
      affectedByGap: gaps.some((g) => ms(g.from) < end && ms(g.to) > start),
      spotter: {
        driver: memberDriver(
          spotterFix ? Number(spotterFix.value) : input.plannedSpotters?.[slotNo],
        ),
        manual: markOf(spotterFix) ?? null,
      },
      manual: {
        ...(driverFix ? { driver: markOf(driverFix) } : {}),
        ...(slotNos[i] !== null ? { slot: markOf(slotOf(first)) } : {}),
      },
      stints: group.map((st) => {
        const startFix = correction('stint', String(st.no), 'start');
        const endFix = correction('stint', String(st.no), 'end');
        return {
          no: st.no,
          startedAt: st.startedAt,
          endedAt: st.endedAt,
          manual: {
            ...(startFix ? { start: markOf(startFix) } : {}),
            ...(endFix ? { end: markOf(endFix) } : {}),
          },
        };
      }),
    };
  });

  // A repair stop the last period's stint ended at holds that period running until the exit decides (T13): the same
  // driver carrying on keeps one period. It holds while the stop is under way, and briefly after the exit, until the
  // next stint is recorded. Only while live: after End race the record is frozen.
  const lastPeriod = periods.at(-1);
  if (
    input.live &&
    lastPeriod?.endedAt &&
    lastPeriod.stintNos.at(-1) === stints.at(-1)?.no &&
    stops.some(
      (s) =>
        carriesPeriodOn(s.kind) &&
        Math.abs(ms(s.enteredAt) - ms(lastPeriod.endedAt!)) <= HOLD_ENTRY_S * 1000 &&
        (s.exitedAt === null || ms(input.now) - ms(s.exitedAt) < HOLD_EXIT_S * 1000),
    )
  ) {
    periods[periods.length - 1] = { ...lastPeriod, endedAt: null, running: true };
  }

  const incidents = incidentsOf(input, stints, stops);

  const live = input.live;
  return {
    session: input.sessionKey,
    currentDriver: live === null ? null : (driverOf(live.driverId) ?? 'unconfirmed'),
    periods,
    stops,
    incidents,
    gaps,
    lapsByDriver: input.lapsByDriver.flatMap((l) => {
      const driver = driverOf(l.driverId);
      return driver ? [{ driver, laps: l.laps }] : [];
    }),
  };
}

/** One piece of evidence of an incident, as a time interval. */
interface Evidence {
  kind: 'contact' | 'tow' | 'repair' | 'trouble';
  start: number;
  /** Null while open. */
  end: number | null;
  tow?: ActualsTowInput;
  stop?: ActualStop;
}

/**
 * The car's incidents (A6a, A6b, A7): contact (an incident-count rise with trouble within 10 s), tows (a confirmed one
 * standing for any inferred one it overlaps) and repair stops start one; evidence within 10 minutes of its last joins
 * it, and trouble running extends it. It ends when the last of it ends: back at race pace.
 */
function incidentsOf(
  input: ActualsInput,
  stints: readonly ActualsStintInput[],
  stops: readonly ActualStop[],
): ActualIncident[] {
  const nowMs = ms(input.now);
  const endOf = (e: { end: number | null }) => e.end ?? nowMs;
  const interval = (from: string, to: string | null) => ({
    start: ms(from),
    end: to === null ? null : ms(to),
  });

  const troubles = (input.troubles ?? [])
    .map((t): Evidence => ({ kind: 'trouble', ...interval(t.startedAt, t.endedAt) }))
    .sort((a, b) => a.start - b.start);
  const running = (input.troubles ?? []).filter((t) => t.status !== 'towing');
  const starters: Evidence[] = [];
  for (const rise of input.incidentCounts ?? []) {
    const ts = ms(rise.ts);
    const trouble = running.find(
      (t) =>
        ms(t.startedAt) <= ts + CONTACT_WINDOW_S * 1000 &&
        (t.endedAt === null || ms(t.endedAt) >= ts),
    );
    if (trouble) {
      starters.push({
        kind: 'contact',
        start: ts,
        end: trouble.endedAt === null ? null : ms(trouble.endedAt),
      });
    }
  }
  const tows = [...input.tows].sort((a, b) => Number(b.confirmed) - Number(a.confirmed));
  const kept: ActualsTowInput[] = [];
  const towEnd = (t: ActualsTowInput) => (t.endedAt === null ? nowMs : ms(t.endedAt));
  for (const t of tows) {
    if (kept.some((k) => ms(k.startedAt) <= towEnd(t) && ms(t.startedAt) <= towEnd(k))) continue;
    kept.push(t);
  }
  for (const t of kept) starters.push({ kind: 'tow', ...interval(t.startedAt, t.endedAt), tow: t });
  for (const s of stops) {
    if (s.repair) starters.push({ kind: 'repair', ...interval(s.enteredAt, s.exitedAt), stop: s });
  }
  starters.sort((a, b) => a.start - b.start);

  // Join evidence within 10 minutes of an incident's last; then let trouble running in that reach extend it.
  const groups: Evidence[][] = [];
  for (const e of starters) {
    const group = groups.at(-1);
    const reach = group ? Math.max(...group.map(endOf)) + JOIN_S * 1000 : -Infinity;
    if (group && e.start <= reach) group.push(e);
    else groups.push([e]);
  }
  for (const group of groups) {
    for (const t of troubles) {
      const reach = Math.max(...group.map(endOf)) + JOIN_S * 1000;
      if (t.start >= group[0]!.start && t.start <= reach) group.push(t);
    }
  }

  return groups.map((group): ActualIncident => {
    const start = group[0]!.start;
    const open = group.some((e) => e.end === null);
    const end = open ? null : Math.max(...group.map((e) => e.end!));
    const tow = group.find((e) => e.kind === 'tow');
    const repair = [...group].reverse().find((e) => e.kind === 'repair')?.stop;
    const stint = stints.find(
      (st) => ms(st.startedAt) <= start && (st.endedAt === null || ms(st.endedAt) > start),
    );
    const leftS = repair?.repair?.leftS ?? null;
    return {
      startedAt: new Date(start).toISOString(),
      endedAt: end === null ? null : new Date(end).toISOString(),
      costS: Math.max(0, ((end ?? nowMs) - start) / 1000),
      trigger: group[0]!.kind as ActualIncident['trigger'],
      stint: stint
        ? {
            no: stint.no,
            minutesIn: Math.floor((start - ms(stint.startedAt)) / 60_000),
            lap: input.lapCompletions
              ? input.lapCompletions.filter((c) => ms(c) >= ms(stint.startedAt) && ms(c) < start)
                  .length + 1
              : null,
          }
        : null,
      tow: tow?.tow
        ? { durationS: (endOf(tow) - tow.start) / 1000, confirmed: tow.tow.confirmed }
        : null,
      repair: repair
        ? {
            stopEnteredAt: repair.enteredAt,
            durationS: repair.durationS,
            leftS,
            ...(repair.repair?.estimated ? { estimated: true } : {}),
          }
        : null,
      expectedBackAt:
        open && repair && repair.exitedAt === null && leftS !== null
          ? new Date(nowMs + leftS * 1000).toISOString()
          : null,
    };
  });
}
