import type { BattleStatus, CarState, GapPair, RaceEvent } from '@iracing-engineer/types';

// Diverges from the hub's gap model on purpose: see Docs/Specs/gap-model-battles.md.

interface PairState {
  entry: GapPair;
  samples: Array<{ t: number; gap: number }>;
  /** When the gap last rose above RESOLVE_GAP without dropping back; null while at or below it. */
  aboveResolveSince: number | null;
  pullingAwayArmed: boolean;
}

export interface GapUpdateResult {
  changed: GapPair[];
  events: Pick<RaceEvent, 'type' | 'payload'>[];
}

const BATTLE_GAP = 1.0;
const RESOLVE_GAP = 1.5;
const RESOLVE_AFTER_MS = 2_000;
const CLOSING_ENTER_RATE = 0.1;
const PULLING_AWAY_RATE = 0.3;
const RATE_WINDOW_MS = 10_000;
const MIN_RATE_SPAN_MS = 5_000;
const MIN_RATE_SAMPLES = 3;
const LAPPED_FRACTION = 0.8;

const isActive = (status: BattleStatus) => status === 'battle' || status === 'closing';

/** Unordered: a pass keeps the pair and its history. */
const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** The trailing car's last lap time, else its best, else null. */
function referenceLapTime(trail: CarState): number | null {
  if (trail.lastLapTime > 0) return trail.lastLapTime;
  if (trail.bestLapTime > 0) return trail.bestLapTime;
  return null;
}

/** Least-squares slope of the gap over the window, as seconds per lap (positive = closing). */
function closingRateOf(samples: PairState['samples'], lapTime: number | null): number | null {
  if (lapTime === null || samples.length < MIN_RATE_SAMPLES) return null;
  const t0 = samples[0].t;
  if (samples[samples.length - 1].t - t0 < MIN_RATE_SPAN_MS) return null;

  const xs = samples.map((s) => (s.t - t0) / 1000);
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = samples.reduce((a, s) => a + s.gap, 0) / samples.length;
  let num = 0;
  let den = 0;
  samples.forEach((s, i) => {
    num += (xs[i] - meanX) * (s.gap - meanY);
    den += (xs[i] - meanX) ** 2;
  });
  const rate = -(num / den) * lapTime;
  return rate === 0 ? 0 : rate; // no -0
}

/** Adjacent couples within each class, in class order. */
function classPairs(field: Record<number, CarState>): Array<[CarState, CarState]> {
  // Empty SDK slots, the pace car and unclassified cars sit at position 0 or off the world (lap < 0).
  const classes = new Map<number, CarState[]>();
  for (const car of Object.values(field)) {
    if (car.position <= 0 || car.classPosition <= 0 || car.lapCompleted < 0) continue;
    const group = classes.get(car.carClassId) ?? [];
    group.push(car);
    classes.set(car.carClassId, group);
  }

  const pairs: Array<[CarState, CarState]> = [];
  for (const group of classes.values()) {
    group.sort((a, b) => a.classPosition - b.classPosition || a.carIdx - b.carIdx);
    for (let i = 0; i < group.length - 1; i++) pairs.push([group[i], group[i + 1]]);
  }
  return pairs;
}

export class GapModelEngine {
  private pairs: Map<string, PairState> = new Map();

  /** Updates the pairs of cars adjacent within their class from one session frame taken at `nowMs`. */
  update(field: Record<number, CarState>, nowMs: number): GapUpdateResult {
    const changed: GapPair[] = [];
    const events: GapUpdateResult['events'] = [];
    const seen = new Set<string>();

    for (const [lead, trail] of classPairs(field)) {
      const key = pairKey(lead.carIdx, trail.carIdx);
      seen.add(key);

      const gapSeconds = Math.abs(trail.gapToLeader - lead.gapToLeader);
      let pair = this.pairs.get(key);
      if (!pair) {
        pair = {
          entry: {
            leadCarIdx: lead.carIdx,
            trailCarIdx: trail.carIdx,
            gapSeconds,
            closingRate: null,
            lapsToContact: null,
            battleStatus: 'open',
          },
          samples: [],
          aboveResolveSince: null,
          pullingAwayArmed: true,
        };
        this.pairs.set(key, pair);
      }

      pair.samples.push({ t: nowMs, gap: gapSeconds });
      pair.samples = pair.samples.filter((s) => nowMs - s.t <= RATE_WINDOW_MS);

      const lapTime = referenceLapTime(trail);
      const closingRate = closingRateOf(pair.samples, lapTime);
      const lapsToContact =
        closingRate !== null && closingRate > 0 ? gapSeconds / closingRate : null;
      const lapped =
        trail.gapToLeader < 0 || (lapTime !== null && gapSeconds > LAPPED_FRACTION * lapTime);

      if (gapSeconds > RESOLVE_GAP) pair.aboveResolveSince ??= nowMs;
      else pair.aboveResolveSince = null;

      const prev = pair.entry.battleStatus;
      let next: BattleStatus = prev;
      if (lapped) {
        next = 'open';
      } else if (gapSeconds <= BATTLE_GAP) {
        next = 'battle';
      } else if (prev === 'battle') {
        const resolved =
          pair.aboveResolveSince !== null && nowMs - pair.aboveResolveSince >= RESOLVE_AFTER_MS;
        next = resolved ? 'resolved' : 'battle';
      } else if (
        (prev === 'open' || prev === 'resolved') &&
        closingRate !== null &&
        closingRate > CLOSING_ENTER_RATE
      ) {
        next = 'closing';
      } else if (prev === 'closing' && (closingRate === null || closingRate <= 0)) {
        next = 'open';
      }

      pair.entry = {
        leadCarIdx: lead.carIdx,
        trailCarIdx: trail.carIdx,
        gapSeconds,
        closingRate,
        lapsToContact,
        battleStatus: next,
      };
      const ids = { leadCarIdx: lead.carIdx, trailCarIdx: trail.carIdx };

      if (next !== prev) {
        changed.push(pair.entry);
        if (next === 'battle') {
          events.push({ type: 'gap:battle', payload: { ...ids, gapSeconds } });
        } else if (next === 'closing') {
          events.push({ type: 'gap:closing', payload: { ...ids, gapSeconds, lapsToContact } });
        }
        if (isActive(prev) && !isActive(next)) {
          events.push({ type: 'gap:resolved', payload: ids });
        }
      }

      // Checked against the new status; the rate window's minimum span makes the growth a sustained one.
      if (isActive(next) && closingRate !== null && closingRate < -PULLING_AWAY_RATE) {
        if (pair.pullingAwayArmed) {
          events.push({ type: 'gap:pulling_away', payload: { ...ids, gapDelta: -closingRate } });
          pair.pullingAwayArmed = false;
        }
      } else {
        pair.pullingAwayArmed = true;
      }
    }

    // Pairs no longer adjacent are gone; an active one ends with gap:resolved so every episode has an end.
    for (const [key, pair] of this.pairs) {
      if (seen.has(key)) continue;
      if (isActive(pair.entry.battleStatus)) {
        events.push({
          type: 'gap:resolved',
          payload: { leadCarIdx: pair.entry.leadCarIdx, trailCarIdx: pair.entry.trailCarIdx },
        });
      }
      this.pairs.delete(key);
    }

    return { changed, events };
  }

  /** New session: forget all pairs. */
  reset(): void {
    this.pairs.clear();
  }

  getEntries(): GapPair[] {
    return Array.from(this.pairs.values()).map((p) => p.entry);
  }
}
