import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { IncidentTracker } from './incidents.js';
import type { LiveFrame } from '@iracing-engineer/types';

const frame = (my: number, team: number): LiveFrame =>
  ({
    playerCarIdx: 0,
    lapCompleted: 4,
    playerCarMyIncidentCount: my,
    playerCarTeamIncidentCount: team,
  }) as LiveFrame;
const who = { playerId: 'me', occupantId: 'mate' };

describe('IncidentTracker', () => {
  it(`attributes the player's increase to the player ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    expect(t.onLive(frame(0, 0), 1, who)).to.have.length(0);
    const r = t.onLive(frame(2, 2), 2, who);
    expect(r).to.have.length(1);
    expect(r[0]).to.include({ driverId: 'me', delta: 2, source: 'driver', carIdx: 0, lap: 4 });
  });

  it(`attributes team-only increases to the car's occupant ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(1, 3), 1, who);
    const r = t.onLive(frame(1, 7), 2, who);
    expect(r[0]).to.include({ driverId: 'mate', delta: 4, source: 'team' });
  });

  it(`splits a frame where both rose ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    t.onLive(frame(0, 0), 1, who);
    const r = t.onLive(frame(1, 3), 2, who);
    expect(r.map((x) => [x.source, x.delta])).to.deep.equal([
      ['driver', 1],
      ['team', 2],
    ]);
  });

  it(`does not count the first frame or a counter that goes down ${TestTypes.UNIT}`, () => {
    const t = new IncidentTracker('k');
    expect(t.onLive(frame(5, 9), 1, who)).to.have.length(0);
    expect(t.onLive(frame(0, 0), 2, who)).to.have.length(0);
  });
});
