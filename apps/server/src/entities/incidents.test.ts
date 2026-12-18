import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { IncidentTracker, TEAM_HOLD_MS } from './incidents.js';
import type { LiveFrame } from '@iracing-engineer/types';

const frame = (my: number, team: number): LiveFrame =>
  ({
    playerCarIdx: 0,
    lapCompleted: 4,
    playerCarMyIncidentCount: my,
    playerCarTeamIncidentCount: team,
  }) as LiveFrame;
const who = { playerId: 'me', occupantId: 'mate', teamShare: true };

describe('IncidentTracker', () => {
  it(`attributes the player's increase to the player ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    expect(t.onLive(frame(0, 0), 1, who)).to.have.length(0);
    const r = t.onLive(frame(2, 2), 2, who);
    expect(r).to.have.length(1);
    expect(r[0]).to.include({ driverId: 'me', delta: 2, source: 'driver', carIdx: 0, lap: 4 });
  });

  it(`holds a team-only increase instead of recording it at once ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(1, 3), 1, who);

    expect(t.onLive(frame(1, 7), 2, who)).to.have.length(0);
  });

  it(`attributes a held team-only increase to the occupant once the hold has passed ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(1, 3), 1, who);
    t.onLive(frame(1, 7), 2, who);

    const r = t.onLive(frame(1, 7), 2 + TEAM_HOLD_MS, who);

    expect(r).to.have.length(1);
    expect(r[0]).to.include({ driverId: 'mate', delta: 4, source: 'team', ts: 2, lap: 4 });
  });

  it(`keeps the occupant seen when a held increase started ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    t.onLive(frame(0, 2), 2, who);

    const r = t.onLive(frame(0, 2), 2 + TEAM_HOLD_MS, {
      playerId: 'me',
      occupantId: 'next',
      teamShare: true,
    });

    expect(r[0].driverId).to.equal('mate');
  });

  it(`records the player's increase once when the team counter rose a frame earlier ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    const first = t.onLive(frame(0, 2), 2, who);
    const second = t.onLive(frame(2, 2), 3, who);
    const after = t.onLive(frame(2, 2), 3 + TEAM_HOLD_MS, who);

    expect([...first, ...second, ...after].map((x) => [x.source, x.delta])).to.deep.equal([
      ['driver', 2],
    ]);
  });

  it(`records the player's increase once when the player's counter rose a frame earlier ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    const first = t.onLive(frame(2, 0), 2, who);
    const second = t.onLive(frame(2, 2), 3, who);
    const after = t.onLive(frame(2, 2), 3 + TEAM_HOLD_MS, who);

    expect([...first, ...second, ...after].map((x) => [x.source, x.delta])).to.deep.equal([
      ['driver', 2],
    ]);
  });

  it(`records the player's increase once when both rose on the same frame ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    const same = t.onLive(frame(2, 2), 2, who);
    const after = t.onLive(frame(2, 2), 2 + TEAM_HOLD_MS, who);

    expect([...same, ...after].map((x) => [x.source, x.delta])).to.deep.equal([['driver', 2]]);
  });

  it(`splits a frame where both rose, the team-mate's share after the hold ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    const now = t.onLive(frame(1, 3), 2, who);
    const later = t.onLive(frame(1, 3), 2 + TEAM_HOLD_MS, who);

    expect([...now, ...later].map((x) => [x.source, x.delta])).to.deep.equal([
      ['driver', 1],
      ['team', 2],
    ]);
  });

  it(`writes a held increase on flush ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    t.onLive(frame(0, 3), 2, who);

    expect(t.flush().map((x) => [x.source, x.delta])).to.deep.equal([['team', 3]]);
  });

  it(`writes nothing on flush when nothing is held ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);

    expect(t.flush()).to.deep.equal([]);
  });

  it(`counts a team-mate's increase after a counter reset from the new baseline ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(5, 9), 1, who);
    t.onLive(frame(0, 0), 2, who);
    t.onLive(frame(0, 2), 3, who);

    const r = t.onLive(frame(0, 2), 3 + TEAM_HOLD_MS, who);

    expect(r.map((x) => [x.source, x.delta])).to.deep.equal([['team', 2]]);
  });

  it(`does not record a team-mate's increase twice ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    t.onLive(frame(0, 2), 2, who);
    const first = t.onLive(frame(0, 2), 2 + TEAM_HOLD_MS, who);
    const again = t.onLive(frame(0, 2), 2 + 3 * TEAM_HOLD_MS, who);

    expect([first.length, again.length]).to.deep.equal([1, 0]);
  });

  it(`does not count the first frame or a counter that goes down ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    expect(t.onLive(frame(5, 9), 1, who)).to.have.length(0);
    expect(t.onLive(frame(0, 0), 2, who)).to.have.length(0);
  });

  it(`counts no team-mate share when the team-mate has a client of their own ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    const shared = { ...who, teamShare: false };
    t.onLive(frame(0, 0), 1, shared);
    t.onLive(frame(0, 2), 2, shared);

    expect(t.onLive(frame(0, 2), 2 + TEAM_HOLD_MS, shared)).to.deep.equal([]);
  });

  it(`still counts the driver's own incidents without a team-mate share ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    const shared = { ...who, teamShare: false };
    t.onLive(frame(0, 0), 1, shared);

    const r = t.onLive(frame(2, 2), 2, shared);

    expect(r.map((x) => [x.source, x.delta, x.driverId])).to.deep.equal([['driver', 2, 'me']]);
  });

  it(`starts a fresh baseline when the share counts again ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, { ...who, teamShare: false });
    t.onLive(frame(0, 4), 2, { ...who, teamShare: false });
    t.onLive(frame(0, 4), 3, who);

    expect(t.onLive(frame(0, 4), 3 + TEAM_HOLD_MS, who)).to.deep.equal([]);
  });
});
