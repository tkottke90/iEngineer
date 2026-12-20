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
    inPit: { enteredAt: string; repairLeftS: number | null } | null;
  } | null;
  now: string;
  /** Hand corrections, laid over what telemetry recorded (Docs/Specs/schedule-corrections.md §1). */
  corrections?: readonly ActualsCorrectionInput[];
  /** Each slot's planned spotter (user id): the actual one unless corrected (T5). */
  plannedSpotters?: Readonly<Record<number, number>>;
  /** Members' names by user id, for a corrected driver or spotter. */
  membersById?: Readonly<Record<number, string>>;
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

export const ACTUAL_STOP_KINDS = ['ordinary', 'driver_change', 'repair'] as const;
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
  } | null;
  change: { from: ActualDriver | null; to: ActualDriver | null } | null;
  /** Its kind was set, or its repair cleared, by hand (RT8). */
  manual: ManualMark | null;
}

/** A tow, the repair stop after it and the track time between (RT10, A6). */
export interface ActualIncident {
  startedAt: string;
  endedAt: string | null;
  durationS: number;
  tow: { confirmed: boolean };
  /** The repair stop's entry, when one followed. */
  stopEnteredAt: string | null;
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
const TOW_TO_STOP_S = 600;

const ms = (iso: string) => Date.parse(iso);
const seconds = (from: string, to: string) => Math.max(0, (ms(to) - ms(from)) / 1000);

export function actualsOf(input: ActualsInput): ScheduleActuals {
  if (input.sessionKey === null) return NO_ACTUALS;
  const corrections = input.corrections ?? [];
  const correction = (target: CorrectionTarget, key: string, field: CorrectionField) =>
    corrections.find((c) => c.target === target && c.key === key && c.field === field);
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

  /** A stop's kind set, or its repair cleared, by hand (RT8): overrides detection. */
  const correctedStop = (stop: ActualStop): ActualStop => {
    const kind = correction('stop', stop.enteredAt, 'kind');
    const cleared = correction('stop', stop.enteredAt, 'repair');
    if (!kind && !cleared) return stop;
    const out = { ...stop };
    if (cleared) {
      out.repair = null;
      if (out.kind === 'repair') out.kind = 'ordinary';
    }
    if (kind) {
      out.kind = kind.value as ActualStopKind;
      if (out.kind === 'repair' && !out.repair) {
        out.repair = { certainty: 'confirmed', leftS: null, optLeftS: null };
      }
      if (out.kind !== 'driver_change') out.change = null;
    }
    const latest = [kind, cleared]
      .filter((c): c is ActualsCorrectionInput => c !== undefined)
      .sort((a, b) => ms(b.at) - ms(a.at))[0];
    out.manual = markOf(latest)!;
    return out;
  };

  const stops = [...input.stops]
    .sort((a, b) => ms(a.enteredAt) - ms(b.enteredAt))
    .map((s): ActualStop => {
      const open = s.exitedAt === null;
      const livePit =
        open && input.live?.inPit && input.live.inPit.enteredAt === s.enteredAt
          ? input.live.inPit
          : null;
      const repairLeftS = livePit?.repairLeftS ?? s.repairLeftS;
      const durationS = open ? seconds(s.enteredAt, input.now) : (s.durationS ?? 0);
      const repaired =
        durationS > input.repairThresholdS || (repairLeftS ?? 0) > input.repairThresholdS;
      const repair = repaired
        ? {
            certainty: (repairLeftS ?? 0) > 0 ? ('confirmed' as const) : ('probable' as const),
            leftS: repairLeftS,
            optLeftS: s.optRepairLeftS,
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
        kind: changed ? 'driver_change' : repair ? 'repair' : 'ordinary',
        repair,
        change: changed ? { from: driverOf(before), to: driverOf(after) } : null,
        manual: null,
      };
      return correctedStop(detected);
    });
  // A stop under way that the session has not recorded yet (it records a stop at its exit).
  const inPit = input.live?.inPit;
  if (inPit && !stops.some((s) => s.enteredAt === inPit.enteredAt)) {
    const durationS = seconds(inPit.enteredAt, input.now);
    const repaired =
      durationS > input.repairThresholdS || (inPit.repairLeftS ?? 0) > input.repairThresholdS;
    stops.push({
      lap: null,
      enteredAt: inPit.enteredAt,
      exitedAt: null,
      durationS,
      kind: repaired ? 'repair' : 'ordinary',
      repair: repaired
        ? {
            certainty: (inPit.repairLeftS ?? 0) > 0 ? 'confirmed' : 'probable',
            leftS: inPit.repairLeftS,
            optLeftS: null,
          }
        : null,
      change: null,
      manual: null,
    });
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
      stop?.kind === 'repair' &&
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

  // Tows: a confirmed one stands for any inferred one it overlaps. Each, with the repair stop after it, is an incident.
  const tows = [...input.tows].sort((a, b) => Number(b.confirmed) - Number(a.confirmed));
  const kept: ActualsTowInput[] = [];
  const endOf = (t: ActualsTowInput) => (t.endedAt === null ? ms(input.now) : ms(t.endedAt));
  for (const t of tows) {
    if (kept.some((k) => ms(k.startedAt) <= endOf(t) && ms(t.startedAt) <= endOf(k))) continue;
    kept.push(t);
  }
  kept.sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
  const incidents = kept.map((t, i): ActualIncident => {
    const next = kept[i + 1];
    const stop = stops.find(
      (s) =>
        s.kind !== 'ordinary' &&
        s.repair !== null &&
        ms(s.enteredAt) >= ms(t.startedAt) &&
        ms(s.enteredAt) <= endOf(t) + TOW_TO_STOP_S * 1000 &&
        (!next || ms(s.enteredAt) < ms(next.startedAt)),
    );
    const endedAt = stop ? stop.exitedAt : t.endedAt;
    return {
      startedAt: t.startedAt,
      endedAt,
      durationS: seconds(t.startedAt, endedAt ?? input.now),
      tow: { confirmed: t.confirmed },
      stopEnteredAt: stop?.enteredAt ?? null,
    };
  });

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
