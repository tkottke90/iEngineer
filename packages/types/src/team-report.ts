// The Insights drawer's Team and Drivers views (Docs/Specs/spotter-insights-views.md): the report's shape and maths.

/** Drive-through at `firstAt` incidents, then every `everyN`; disqualified at `dqAt`. */
export interface IncidentLimits {
  firstAt: number;
  everyN: number | null;
  dqAt: number | null;
}

/** `PUT /api/v1/sessions/:key/incident-limits`; `firstAt: null` removes them. */
export interface IncidentLimitsRequest {
  carIdx: number;
  firstAt: number | null;
  everyN: number | null;
  dqAt: number | null;
}

export interface NextPenalty {
  kind: 'drive_through' | 'disqualification';
  at: number;
  toGo: number;
  /** One heavy contact away. */
  warning: boolean;
}

export interface TeamDriver {
  /** Null for a roster member with no iRacing account or laps. */
  driverId: string | null;
  name: string;
  laps: number;
  /** Pace-valid laps; the statistics below are over these. */
  paceLaps: number;
  avg: number | null;
  stddev: number | null;
  best: number | null;
  incidents: number;
  /** Incidents in each of their stints, oldest first. */
  stints: number[];
  /** Laps still needed for fair share; null when there is no fair share. */
  needed: number | null;
  warning: boolean;
  optedOut: boolean;
}

export interface TeamReport {
  sessionKey: string;
  carIdx: number;
  race: boolean;
  laps: number | null;
  projectedLaps: number | null;
  /** Laps the car completed that were never recorded. */
  unrecordedLaps: number;
  fairShare: { laps: number; driverCount: number; source: 'seen' | 'schedule' } | null;
  incidents: {
    total: number;
    /** The game's count above what can be put against a driver. */
    unassigned: number;
    limits: IncidentLimits | null;
    next: NextPenalty | null;
    disqualified: boolean;
  };
  drivers: TeamDriver[];
}

export interface TeamReportInput {
  sessionKey: string;
  carIdx: number;
  race: boolean;
  laps: readonly { driverId: string | null; lapTime: number | null; validForPace: boolean }[];
  /** Oldest first; times in Unix ms, `endedAt` null while open. */
  stints: readonly { driverId: string | null; startedAt: number; endedAt: number | null }[];
  incidents: readonly { driverId: string | null; ts: number; delta: number }[];
  /** Everyone seen in the car, and their names. */
  seen: ReadonlyMap<string, string>;
  limits: IncidentLimits | null;
  /** The game's team incident count; null when not being reported. */
  teamIncidents: number | null;
  /** The car's completed laps as the game counts them; null when the session is not live. */
  lapCompleted: number | null;
  lapsTotal: number | null;
  timeRemainingS: number | null;
  /** Session start, Unix ms; null when unknown. */
  startedAt: number | null;
  now: number;
  /** A linked schedule's figures, which stand in for our own so both pages agree. */
  schedule: {
    value: number | null;
    driverCount: number;
    projectedLaps: number;
    drivers: readonly {
      driverId: string | null;
      name: string;
      warning: boolean;
      optedOut: boolean;
    }[];
  } | null;
}

/** A penalty this few incidents away is a warning: one heavy contact. */
const WARNING_INCIDENTS = 4;

/** The next penalty above `total`, or null when none is left. */
export function nextPenalty(total: number, limits: IncidentLimits): NextPenalty | null {
  const { firstAt, everyN, dqAt } = limits;
  if (dqAt !== null && total >= dqAt) return null;
  let at: number | null = null;
  if (total < firstAt) at = firstAt;
  else if (everyN !== null) at = firstAt + (Math.floor((total - firstAt) / everyN) + 1) * everyN;
  let kind: NextPenalty['kind'] = 'drive_through';
  if (dqAt !== null && (at === null || dqAt <= at)) {
    at = dqAt;
    kind = 'disqualification';
  }
  if (at === null) return null;
  return { kind, at, toGo: at - total, warning: at - total <= WARNING_INCIDENTS };
}

function stats(times: number[]) {
  if (times.length === 0) return { avg: null, stddev: null, best: null };
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  // Sample standard deviation: one lap says nothing about spread.
  const stddev =
    times.length < 2
      ? null
      : Math.sqrt(times.reduce((a, t) => a + (t - avg) ** 2, 0) / (times.length - 1));
  return { avg, stddev, best: Math.min(...times) };
}

function projectedLapsOf(input: TeamReportInput, done: number): number | null {
  if (input.lapsTotal !== null) return input.lapsTotal;
  const { timeRemainingS, startedAt, now } = input;
  if (timeRemainingS === null || startedAt === null || done <= 0 || now <= startedAt) return null;
  // The overall average, pits included.
  const average = (now - startedAt) / 1000 / done;
  return Math.floor(done + Math.max(0, timeRemainingS) / average);
}

export function teamReportOf(input: TeamReportInput): TeamReport {
  const recorded = input.laps.length;
  const done = Math.max(input.lapCompleted ?? 0, recorded);
  const unrecorded = done - recorded;
  const { schedule, race } = input;
  const projected = !race ? null : schedule ? schedule.projectedLaps : projectedLapsOf(input, done);

  const ids = new Set<string>(input.seen.keys());
  for (const r of [...input.laps, ...input.stints, ...input.incidents]) {
    if (r.driverId !== null) ids.add(r.driverId);
  }
  const driverCount = schedule ? schedule.driverCount : ids.size;
  const value = !race
    ? null
    : schedule
      ? schedule.value
      : projected !== null && driverCount > 0
        ? Math.ceil((projected / driverCount) * 0.25)
        : null;
  const left = projected === null ? null : projected - done;

  const listed = new Map<string | null, string>(
    [...ids].map((id) => [id, input.seen.get(id) ?? 'Unknown driver']),
  );
  const rostered = new Map<string, NonNullable<TeamReportInput['schedule']>['drivers'][number]>();
  for (const d of schedule?.drivers ?? []) {
    const id = d.driverId ?? [...listed].find(([, name]) => name === d.name)?.[0] ?? null;
    const key = id ?? `roster:${d.name}`;
    rostered.set(key, d);
    if (!listed.has(id) || id === null) listed.set(key, d.name);
  }

  const drivers: TeamDriver[] = [...listed].map(([key, name]) => {
    const driverId = key === null || key.startsWith('roster:') ? null : key;
    const mine = driverId === null ? [] : input.laps.filter((l) => l.driverId === driverId);
    const times = mine.flatMap((l) =>
      l.validForPace && l.lapTime !== null && l.lapTime > 0 ? [l.lapTime] : [],
    );
    const incidents =
      driverId === null ? [] : input.incidents.filter((i) => i.driverId === driverId);
    const stints = input.stints
      .filter((s) => driverId !== null && s.driverId === driverId)
      .map((s) =>
        input.incidents
          .filter((i) => i.ts >= s.startedAt && (s.endedAt === null || i.ts < s.endedAt))
          .reduce((a, i) => a + i.delta, 0),
      );
    const roster = key === null ? undefined : rostered.get(key);
    const needed = value === null ? null : Math.max(0, value - mine.length);
    // Laps nobody recorded could be this driver's: say nothing while they cover what is needed.
    const atRisk =
      needed !== null &&
      needed > unrecorded &&
      (schedule ? (roster?.warning ?? false) : left !== null && needed > left);
    const optedOut = roster?.optedOut ?? false;
    return {
      driverId,
      name,
      laps: mine.length,
      paceLaps: times.length,
      ...stats(times),
      incidents: incidents.reduce((a, i) => a + i.delta, 0),
      stints,
      needed,
      warning: atRisk && !optedOut,
      optedOut,
    };
  });
  drivers.sort((a, b) => b.laps - a.laps || a.name.localeCompare(b.name));

  const assigned = drivers.reduce((a, d) => a + d.incidents, 0);
  const sum = input.incidents.reduce((a, i) => a + i.delta, 0);
  const total = Math.max(input.teamIncidents ?? 0, sum);
  const limits = race ? input.limits : null;

  return {
    sessionKey: input.sessionKey,
    carIdx: input.carIdx,
    race,
    laps: done > 0 ? done : null,
    projectedLaps: projected,
    unrecordedLaps: unrecorded,
    fairShare:
      value === null ? null : { laps: value, driverCount, source: schedule ? 'schedule' : 'seen' },
    incidents: {
      total,
      unassigned: total - assigned,
      limits,
      next: limits ? nextPenalty(total, limits) : null,
      disqualified: limits?.dqAt != null && total >= limits.dqAt,
    },
    drivers,
  };
}
