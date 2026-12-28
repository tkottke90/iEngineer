import type { LiveFrame } from '@iracing-engineer/types';
import type { IncidentRecord } from '../types/persist-records.js';

/** How long a team-only rise waits for the player's own counter to catch up before it counts as a team-mate's. */
export const TEAM_HOLD_MS = 1_000;

interface Held {
  ts: number;
  lap: number | null;
  carIdx: number;
  occupantId: string | null;
}

/**
 * Incidents from the player's counters. Only the player's car reports them:
 * the player's own are exact; whatever the team count gains beyond that is a
 * team-mate's, attributed to the car's occupant at the time it was seen.
 *
 * The team-mates' share is the running total `team - mine` since a baseline
 * frame, not a per-frame difference, so the two counters rising on different
 * frames cannot record one incident twice: a dip (the player's counter first)
 * or a rise the player's counter catches up within TEAM_HOLD_MS (the team
 * counter first) nets to nothing (Docs/Specs/pipeline-flagged-items.md).
 */
export class IncidentTracker {
  private prevMy: number | null = null;
  private prevTeam: number | null = null;
  /** The car the counters were last read for. */
  private car: number | null = null;
  /** `team - mine` at the baseline frame. */
  private base: number | null = null;
  /** Team-mate incidents recorded since the baseline. */
  private recorded = 0;
  /** The team-mates' share above `recorded` at the last frame. */
  private ahead = 0;
  private held: Held | null = null;

  constructor(private readonly sessionKey: string) {}

  onLive(
    frame: LiveFrame,
    now: number,
    who: { playerId: string | null; occupantId: string | null; teamShare: boolean },
  ): IncidentRecord[] {
    const out: IncidentRecord[] = [];
    const my = frame.playerCarMyIncidentCount;
    const team = frame.playerCarTeamIncidentCount;
    const carIdx = frame.playerCarIdx;
    if (carIdx === null) return out;
    const lap = frame.lapCompleted;
    this.car = carIdx;

    const myDelta = my !== null && this.prevMy !== null ? Math.max(0, my - this.prevMy) : 0;
    if (myDelta > 0) {
      out.push({
        kind: 'incident',
        sessionKey: this.sessionKey,
        carIdx,
        driverId: who.playerId,
        ts: now,
        lap,
        delta: myDelta,
        source: 'driver',
      });
    }

    if (!who.teamShare) {
      // A team-mate with a client of their own records their incidents: no share here, and a fresh baseline later.
      this.base = null;
      this.held = null;
    } else if (my !== null && team !== null) {
      // A counter going down (a reset) starts a new baseline; nothing is counted across it.
      const reset =
        (this.prevMy !== null && my < this.prevMy) ||
        (this.prevTeam !== null && team < this.prevTeam);
      if (this.base === null || reset) {
        this.base = team - my;
        this.recorded = 0;
        this.ahead = 0;
        this.held = null;
      } else {
        this.ahead = team - my - this.base - this.recorded;
        if (this.ahead <= 0) this.held = null;
        else if (!this.held) this.held = { ts: now, lap, carIdx, occupantId: who.occupantId };
        if (this.held && now - this.held.ts >= TEAM_HOLD_MS) out.push(...this.flush());
      }
    }
    if (my !== null) this.prevMy = my;
    if (team !== null) this.prevTeam = team;
    return out;
  }

  /** The game's team incident count for the car, as this client last reported it. */
  teamCount(carIdx: number): number | null {
    return this.car === carIdx ? this.prevTeam : null;
  }

  /** The team-mates' share still held, as their incident; after the hold, and at session end. */
  flush(): IncidentRecord[] {
    const held = this.held;
    const delta = this.ahead;
    this.held = null;
    if (!held || delta <= 0) return [];
    this.recorded += delta;
    this.ahead = 0;
    return [
      {
        kind: 'incident',
        sessionKey: this.sessionKey,
        carIdx: held.carIdx,
        driverId: held.occupantId,
        ts: held.ts,
        lap: held.lap,
        delta,
        source: 'team',
      },
    ];
  }
}
