import type { LiveFrame } from '@iracing-engineer/types';
import type { IncidentRecord } from '../types/persist-records.js';

/**
 * Incidents from the player's counters. Only the player's car reports them:
 * the player's own are exact; whatever the team count gains beyond that is a
 * team-mate's, attributed to the car's occupant at the time it was seen.
 */
export class IncidentTracker {
  private prevMy: number | null = null;
  private prevTeam: number | null = null;

  constructor(private readonly sessionKey: string) {}

  onLive(
    frame: LiveFrame,
    now: number,
    who: { playerId: string | null; occupantId: string | null },
  ): IncidentRecord[] {
    const out: IncidentRecord[] = [];
    const my = frame.playerCarMyIncidentCount;
    const team = frame.playerCarTeamIncidentCount;
    const carIdx = frame.playerCarIdx;
    if (carIdx === null) return out;
    const myDelta = my !== null && this.prevMy !== null ? Math.max(0, my - this.prevMy) : 0;
    const teamDelta =
      team !== null && this.prevTeam !== null ? Math.max(0, team - this.prevTeam) : 0;
    if (my !== null) this.prevMy = my;
    if (team !== null) this.prevTeam = team;
    const lap = frame.lapCompleted;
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
    const other = teamDelta - myDelta;
    if (other > 0) {
      out.push({
        kind: 'incident',
        sessionKey: this.sessionKey,
        carIdx,
        driverId: who.occupantId,
        ts: now,
        lap,
        delta: other,
        source: 'team',
      });
    }
    return out;
  }
}
