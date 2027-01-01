import { expect } from 'chai';
import { planUpdateMessage } from './plan-update.js';
import { TestTypes } from '../../../../test/helpers/test-types.js';

const linked = (id: number) => ({ name: `Driver ${id}`, discordId: `${id}` });

describe('planUpdateMessage', () => {
  it(`should give one line per member, a swap as one move ${TestTypes.UNIT}`, () => {
    const body = planUpdateMessage(
      {
        off: { driftMin: 18, stoppedMin: null },
        members: [
          {
            userId: 1,
            items: [
              { type: 'lost', role: 'driver', slotNo: 4, start: null },
              { type: 'gained', role: 'driver', slotNo: 6, start: null },
            ],
          },
          { userId: 2, items: [{ type: 'short', laps: 41, needed: 52, race: false }] },
        ],
      },
      'Spa 24h',
      (id) => (id === 2 ? { name: 'Jo', discordId: null } : linked(id)),
    );

    expect(body.content).to.equal(
      'Plan update · Spa 24h\nOff plan: 18 min behind. Ways to adjust are in the live view.\n' +
        '<@1> driving slot 4 → slot 6\nJo short of fair share: planned for 41 of 52 laps',
    );
    expect(body.allowed_mentions).to.deep.equal({ parse: [], users: ['1'] });
  });

  it(`should give the drift, not a stop that has only just begun ${TestTypes.UNIT}`, () => {
    const text = (stoppedMin: number) =>
      planUpdateMessage({ off: { driftMin: 14, stoppedMin }, members: [] }, 'Spa', linked).content;

    expect(text(0)).to.contain('14 min behind');
    expect(text(12)).to.contain('car stopped for 12 min');
  });

  it(`should cut a long update and ping only those it names ${TestTypes.UNIT}`, () => {
    const members = Array.from({ length: 100 }, (_, userId) => ({
      userId,
      items: [{ type: 'gained' as const, role: 'driver' as const, slotNo: 1, start: 0 }],
    }));

    const body = planUpdateMessage({ off: null, members }, 'Spa', linked);

    expect(body.content!.length).to.be.at.most(2000);
    expect(body.content).to.match(/and \d+ more, see the schedule page\.$/);
    expect(body.allowed_mentions!.users!.length).to.be.lessThan(100);
  });
});
