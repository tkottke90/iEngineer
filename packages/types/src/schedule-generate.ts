// The plan generator (Docs/Specs/schedule-generate.md §1): three candidate plans from the roster, availability,
// preferences, the names already set and the rules (G1–G4, G6–G10). It is pure, so the browser runs it on the
// Generate page and the in-race suggestions (sub-project 5) can run it on the server.
//
// `checkPlan` reads local clocks on every call, and a race can have hundreds of slots, so the search scores with
// tables built once per call that mirror `checkPlan`'s rules (`evaluatePlan` is tested against it), and calls
// `checkPlan` only for each candidate's final figures.

import {
  checkPlan,
  fairShareOf,
  outsidePreferred,
  type PlanCheck,
  type PlanInput,
} from './schedule-check.js';
import {
  hoursTouched,
  slotsOf,
  type PositionRole,
  type SchedulePosition,
  type Slot,
} from './schedules.js';

export type GenerateMode = 'fill' | 'regenerate';
export const CANDIDATE_KINDS = ['even', 'warnings', 'preferences'] as const;
export type CandidateKind = (typeof CANDIDATE_KINDS)[number];

export interface CandidateStats {
  /** Laps between the most and the fewest driven, among the members who can drive; null without a lap time. */
  lapSpread: number | null;
  /** The warnings `checkPlan` gives the candidate. */
  warnings: number;
  /** Rather-not hours used, by drivers and spotters (`checkPlan`'s notes). */
  ratherNot: number;
  /** Members whose target stints are met, of those who set one. */
  targetsMet: { met: number; of: number };
  /** Whether every member who can drive reaches the fair share; null without one. */
  aboveFairShare: boolean | null;
}

export interface Candidate {
  kind: CandidateKind;
  /** Every position of the plan, kept and filled, by slot then role. */
  positions: SchedulePosition[];
  /** In regenerate mode, the named positions it gives to someone else, with the name they had. */
  replaced: SchedulePosition[];
  stats: CandidateStats;
  /** The plan check of `positions`, for the preview. */
  check: PlanCheck;
}

export type GenerateResult =
  | { ok: true; candidates: Candidate[] }
  | { ok: false; impossible: { slotNo: number; role: PositionRole }[] };

export interface GenerateOptions {
  /**
   * How many score evaluations each candidate's search may spend. A count, not a clock, so the same input gives the
   * same candidates on any machine; the default keeps the largest race the limits allow within a few seconds (G7).
   */
  maxEvaluations?: number;
  /**
   * Pinned slots (A2, G9; Docs/Specs/schedule-locks-pins.md §2): kept exactly as they are in both modes, their empty
   * positions included.
   */
  pinned?: readonly number[];
}

const DEFAULT_EVALUATIONS = 60_000;
const MAX_ROUNDS = 200;
const MINUTE_MS = 60_000;

const HARD = 2;
const SOFT = 1;

interface Weights {
  spread: number;
  fair: number;
  rules: number;
  soft: number;
  pref: number;
}

/** What each candidate favours (G2). Hard availability and kept positions are constraints, never weighed (G4, G8). */
const WEIGHTS: Record<CandidateKind, Weights> = {
  even: { spread: 10, fair: 5, rules: 2, soft: 1, pref: 1 },
  warnings: { spread: 1, fair: 2, rules: 10, soft: 8, pref: 3 },
  preferences: { spread: 1, fair: 2, rules: 2, soft: 1, pref: 10 },
};

/** The tables a search reads: built once per call. Members are by index into `input.members`. */
interface Tables {
  slots: Slot[];
  memberIds: number[];
  /** `level[m][s]`: 0 open, 1 rather not, 2 can't, for slot index `s`. */
  level: Uint8Array[];
  /** `outside[m][s]`: the slot touches a local hour outside the member's preferred hours. */
  outside: Uint8Array[];
  /** Members free for at least one slot: the ones balance and the fair share are measured over. */
  canDrive: boolean[];
  targets: (number | null)[];
  stintMin: number;
  /** Driving minutes each member needs for the fair share; null without one. */
  fairMin: number | null;
  rules: PlanInput['settings'];
}

function tablesOf(input: PlanInput): Tables {
  const { settings, members } = input;
  const slots = slotsOf(settings);
  const start = settings.startsAt === null ? NaN : Date.parse(settings.startsAt);
  const timed = !Number.isNaN(start);
  const rangeOf = (s: Slot): [number, number] => [
    start + s.startMin * MINUTE_MS,
    start + s.endMin * MINUTE_MS,
  ];
  const hours = timed ? slots.map((s) => hoursTouched(...rangeOf(s))) : [];

  const level = members.map((m) => {
    const row = new Uint8Array(slots.length);
    if (timed) {
      slots.forEach((_, i) => {
        const levels = hours[i].map((h) => m.availability[h]);
        row[i] = levels.includes('hard') ? HARD : levels.includes('soft') ? SOFT : 0;
      });
    }
    return row;
  });
  const outside = members.map((m) => {
    const row = new Uint8Array(slots.length);
    if (timed && m.preferredHours.length > 0 && m.timeZone !== null) {
      for (const n of outsidePreferred(slots, rangeOf, m.preferredHours, m.timeZone))
        row[n - 1] = 1;
    }
    return row;
  });
  const fair = fairShareOf(settings, members.length);
  return {
    slots,
    memberIds: members.map((m) => m.userId),
    level,
    outside,
    canDrive: level.map((row) => row.some((l) => l !== HARD)),
    targets: members.map((m) => m.targetStints),
    stintMin: settings.stintMin ?? 1,
    fairMin:
      fair === null || settings.lapTimeMs === null
        ? null
        : (fair.laps * settings.lapTimeMs) / MINUTE_MS,
    rules: settings,
  };
}

/** A plan in the tables' terms: the member index on each slot's driver and spotter position, -1 for open. */
interface Plan {
  drv: Int32Array;
  spt: Int32Array;
}

interface Terms {
  /** Stints between the most and the least driven, among the members who can drive. */
  spread: number;
  /** Stints short of the fair share, summed over the members who can drive. */
  fair: number;
  /** Warnings, counted as `checkPlan` counts them. */
  rules: number;
  /** Rather-not positions, counted as `checkPlan`'s notes. */
  soft: number;
  /** Driving slots outside preferred hours, plus each target's distance in stints. */
  pref: number;
}

function termsOf(t: Tables, p: Plan): Terms {
  const m = t.memberIds.length;
  const minutes = new Float64Array(m);
  const count = new Int32Array(m);
  const hard = new Uint8Array(m);
  const doubled = new Uint8Array(m);
  let soft = 0;
  let pref = 0;
  let rules = 0;
  const { maxStintsInRow, minRestMin, minStints } = t.rules;
  // The end of each member's last turn so far, for the rest rule; -1 before their first.
  const lastEnd = new Float64Array(m).fill(-1);
  let runMember = -1;
  let runLength = 0;
  let runStart = 0;

  const endRun = () => {
    if (runMember < 0) return;
    if (maxStintsInRow !== null && runLength > maxStintsInRow) rules++;
    if (minRestMin !== null) {
      const before = lastEnd[runMember];
      if (before >= 0 && t.slots[runStart].startMin - before < minRestMin) rules++;
    }
    lastEnd[runMember] = t.slots[runStart + runLength - 1].endMin;
  };

  for (let s = 0; s < t.slots.length; s++) {
    const d = p.drv[s];
    const sp = p.spt[s];
    if (d >= 0) {
      const slot = t.slots[s];
      minutes[d] += slot.endMin - slot.startMin;
      count[d]++;
      if (t.level[d][s] === HARD) hard[d] = 1;
      else if (t.level[d][s] === SOFT) soft++;
      pref += t.outside[d][s];
    }
    if (sp >= 0) {
      if (t.level[sp][s] === HARD) hard[sp] = 1;
      else if (t.level[sp][s] === SOFT) soft++;
      if (sp === d) doubled[sp] = 1;
    }
    if (d !== runMember || d < 0) {
      endRun();
      runMember = d;
      runLength = d < 0 ? 0 : 1;
      runStart = s;
    } else {
      runLength++;
    }
  }
  endRun();

  let most = -Infinity;
  let least = Infinity;
  let fair = 0;
  for (let i = 0; i < m; i++) {
    rules += hard[i] + doubled[i];
    if (minStints !== null && count[i] < minStints) rules++;
    const target = t.targets[i];
    if (target !== null) pref += Math.abs(count[i] - target);
    if (!t.canDrive[i]) continue;
    most = Math.max(most, minutes[i]);
    least = Math.min(least, minutes[i]);
    if (t.fairMin !== null) fair += Math.max(0, t.fairMin - minutes[i]);
  }
  return {
    spread: most === -Infinity ? 0 : (most - least) / t.stintMin,
    fair: fair / t.stintMin,
    rules,
    soft,
    pref,
  };
}

const scoreOf = (terms: Terms, w: Weights) =>
  w.spread * terms.spread +
  w.fair * terms.fair +
  w.rules * terms.rules +
  w.soft * terms.soft +
  w.pref * terms.pref;

/** An open position, which the search fills. */
const OPEN = -1;
/** An empty position of a pinned slot, which nothing fills. */
const KEPT_EMPTY = -2;

/**
 * The open positions and what is kept: fill mode keeps every name, regenerate only the pinned slots, whose empty
 * positions stay empty. Positions off the plan or for someone off the roster are dropped.
 */
function startOf(
  t: Tables,
  input: PlanInput,
  mode: GenerateMode,
  pinned: readonly number[] = [],
): Plan {
  const n = t.slots.length;
  const plan: Plan = { drv: new Int32Array(n).fill(OPEN), spt: new Int32Array(n).fill(OPEN) };
  const kept = new Set(pinned.filter((slotNo) => slotNo >= 1 && slotNo <= n));
  for (const slotNo of kept) {
    plan.drv[slotNo - 1] = KEPT_EMPTY;
    plan.spt[slotNo - 1] = KEPT_EMPTY;
  }
  for (const p of input.positions) {
    const m = t.memberIds.indexOf(p.userId);
    if (m < 0 || p.slotNo < 1 || p.slotNo > n) continue;
    if (mode === 'regenerate' && !kept.has(p.slotNo)) continue;
    (p.role === 'driver' ? plan.drv : plan.spt)[p.slotNo - 1] = m;
  }
  return plan;
}

/**
 * The open positions nobody can take without breaking hard availability (G6). A slot with both positions open needs
 * two free members; a spotter is never the slot's driver.
 */
function impossibleOf(t: Tables, start: Plan): { slotNo: number; role: PositionRole }[] {
  const out: { slotNo: number; role: PositionRole }[] = [];
  for (let s = 0; s < t.slots.length; s++) {
    const free = t.level.flatMap((row, m) => (row[s] === HARD ? [] : [m]));
    const d = start.drv[s];
    const sp = start.spt[s];
    if (d === OPEN && !free.some((m) => m !== sp)) out.push({ slotNo: s + 1, role: 'driver' });
    if (sp === OPEN) {
      const others = d >= 0 ? free.filter((m) => m !== d) : free;
      if (others.length < (d >= 0 ? 1 : 2)) out.push({ slotNo: s + 1, role: 'spotter' });
    }
  }
  return out;
}

/** The greedy fill and local search over the open driver positions, then the spotters (spec §1, Search). */
function search(t: Tables, start: Plan, w: Weights, budget: number): Plan {
  const plan: Plan = { drv: start.drv.slice(), spt: start.spt.slice() };
  const open = [...start.drv.keys()].filter((s) => start.drv[s] === OPEN);
  const members = t.memberIds.map((_, m) => m);
  const canTake = (m: number, s: number) => t.level[m][s] !== HARD && plan.spt[s] !== m;
  let evaluations = 0;
  const score = () => {
    evaluations++;
    return scoreOf(termsOf(t, plan), w);
  };
  const minutesOf = (m: number) => {
    let total = 0;
    for (let s = 0; s < t.slots.length; s++) {
      if (plan.drv[s] === m) total += t.slots[s].endMin - t.slots[s].startMin;
    }
    return total;
  };

  // Greedy: each open driver position in slot order takes the member who scores best; ties go to the member with
  // fewer minutes, then the lower user id.
  for (const s of open) {
    let best = -1;
    let bestScore = Infinity;
    let bestMinutes = Infinity;
    for (const m of members) {
      if (!canTake(m, s)) continue;
      plan.drv[s] = m;
      const value = score();
      const mins = minutesOf(m);
      if (
        value < bestScore - 1e-9 ||
        (Math.abs(value - bestScore) <= 1e-9 &&
          (mins < bestMinutes || (mins === bestMinutes && t.memberIds[m] < t.memberIds[best])))
      ) {
        best = m;
        bestScore = value;
        bestMinutes = mins;
      }
    }
    plan.drv[s] = best;
  }

  // Local search: first improvement over moves (a slot to another member), then swaps (two slots trade members).
  let current = score();
  for (let round = 0; round < MAX_ROUNDS && evaluations < budget; round++) {
    let improved = false;
    for (const s of open) {
      for (const m of members) {
        if (evaluations >= budget) break;
        const was = plan.drv[s];
        if (m === was || !canTake(m, s)) continue;
        plan.drv[s] = m;
        const value = score();
        if (value < current - 1e-9) {
          current = value;
          improved = true;
        } else {
          plan.drv[s] = was;
        }
      }
    }
    for (let i = 0; i < open.length && evaluations < budget; i++) {
      for (let j = i + 1; j < open.length && evaluations < budget; j++) {
        const a = open[i];
        const b = open[j];
        const ma = plan.drv[a];
        const mb = plan.drv[b];
        if (ma === mb || !canTake(mb, a) || !canTake(ma, b)) continue;
        plan.drv[a] = mb;
        plan.drv[b] = ma;
        const value = score();
        if (value < current - 1e-9) {
          current = value;
          improved = true;
        } else {
          plan.drv[a] = ma;
          plan.drv[b] = mb;
        }
      }
    }
    if (!improved) break;
  }

  // Spotters, in slot order: someone free who is not driving the slot, preferring an open hour over a rather-not one
  // (G3), then one not driving either side of it, then the fewest spotting stints, then the lower user id.
  const spotting = new Int32Array(members.length);
  for (let s = 0; s < t.slots.length; s++) if (plan.spt[s] >= 0) spotting[plan.spt[s]]++;
  for (let s = 0; s < t.slots.length; s++) {
    if (plan.spt[s] !== OPEN) continue;
    const near = (m: number) =>
      Number((s > 0 && plan.drv[s - 1] === m) || (s + 1 < t.slots.length && plan.drv[s + 1] === m));
    const choices = members
      .filter((m) => t.level[m][s] !== HARD && plan.drv[s] !== m)
      .sort(
        (a, b) =>
          t.level[a][s] - t.level[b][s] ||
          near(a) - near(b) ||
          spotting[a] - spotting[b] ||
          t.memberIds[a] - t.memberIds[b],
      );
    if (choices.length > 0) {
      plan.spt[s] = choices[0];
      spotting[choices[0]]++;
    }
  }
  return plan;
}

function positionsOf(t: Tables, p: Plan): SchedulePosition[] {
  const out: SchedulePosition[] = [];
  for (let s = 0; s < t.slots.length; s++) {
    if (p.drv[s] >= 0) out.push({ slotNo: s + 1, role: 'driver', userId: t.memberIds[p.drv[s]] });
    if (p.spt[s] >= 0) out.push({ slotNo: s + 1, role: 'spotter', userId: t.memberIds[p.spt[s]] });
  }
  return out;
}

function statsOf(t: Tables, input: PlanInput, check: PlanCheck): CandidateStats {
  const able = check.totals.filter((_, i) => t.canDrive[i]);
  const laps = able.map((x) => x.projectedLaps).filter((x): x is number => x !== null);
  const withTarget = check.totals.filter((x) => x.target !== null);
  return {
    lapSpread:
      input.settings.lapTimeMs === null || laps.length === 0
        ? null
        : Math.max(...laps) - Math.min(...laps),
    warnings: check.warnings.length,
    ratherNot: check.notes.length,
    targetsMet: {
      met: withTarget.filter((x) => x.driving === x.target).length,
      of: withTarget.length,
    },
    aboveFairShare:
      check.fairShare === null
        ? null
        : able.every((x) => (x.projectedLaps ?? 0) >= check.fairShare!.laps),
  };
}

/** The three candidates (G2), or the positions that make any plan impossible (G6). */
export function generatePlans(
  input: PlanInput,
  mode: GenerateMode,
  options: GenerateOptions = {},
): GenerateResult {
  const t = tablesOf(input);
  const start = startOf(t, input, mode, options.pinned);
  const impossible = impossibleOf(t, start);
  if (impossible.length > 0) return { ok: false, impossible };

  const budget = options.maxEvaluations ?? DEFAULT_EVALUATIONS;
  // The names set now on positions the plan has, for listing what regenerate replaces.
  const named = input.positions.filter(
    (p) => p.slotNo >= 1 && p.slotNo <= t.slots.length && t.memberIds.includes(p.userId),
  );
  const candidates = CANDIDATE_KINDS.map((kind): Candidate => {
    const plan = search(t, start, WEIGHTS[kind], budget);
    const positions = positionsOf(t, plan);
    const check = checkPlan({ ...input, positions });
    const replaced =
      mode === 'regenerate'
        ? named.filter(
            (was) =>
              !positions.some(
                (p) => p.slotNo === was.slotNo && p.role === was.role && p.userId === was.userId,
              ),
          )
        : [];
    return { kind, positions, replaced, stats: statsOf(t, input, check), check };
  });
  return { ok: true, candidates };
}

/**
 * @internal The search's own count of a plan's warnings and rather-not positions, which must match `checkPlan`'s
 * (the tests compare them). Exposed for those tests only.
 */
export function evaluatePlan(input: PlanInput): { warnings: number; notes: number } {
  const t = tablesOf(input);
  const terms = termsOf(t, startOf(t, input, 'fill'));
  return { warnings: terms.rules, notes: terms.soft };
}
