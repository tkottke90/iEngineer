import { describe, it } from 'mocha';
import { expect } from 'chai';
import {
  neighbourCars,
  resolveCars,
  resolveTargets,
  type AliasContext,
  type StandingRow,
} from '../../../../src/overlays/metrics/aliases.js';

const row = (
  carIdx: number,
  position: number | null,
  classPosition: number | null = position,
  className: string | null = 'GT3',
): StandingRow => ({ carIdx, position, classPosition, className });

const ctx = (over: Partial<AliasContext> = {}): AliasContext => ({
  standings: [row(10, 1), row(11, 2), row(12, 3), row(13, 4), row(14, 5)],
  playerIdx: 12,
  cameraIdx: 14,
  occupant: (i) => `d${i}`,
  ...over,
});

describe('resolveCars', () => {
  it('finds the cars around the player, the leader and the camera', () => {
    expect(resolveCars(ctx())).to.deep.equal({
      player: 12,
      camera: 14,
      ahead: 11,
      behind: 13,
      leader: 10,
      classLeader: 10,
    });
  });

  it('has nobody ahead of the leader or behind the last car', () => {
    expect(resolveCars(ctx({ playerIdx: 10 })).ahead).to.equal(null);
    expect(resolveCars(ctx({ playerIdx: 14 })).behind).to.equal(null);
  });

  it('orders by position, whatever the order of the standings', () => {
    const standings = [row(1, 3), row(2, 1), row(3, 2)];
    const r = resolveCars(ctx({ standings, playerIdx: 3 }));
    expect([r.ahead, r.behind, r.leader]).to.deep.equal([2, 1, 2]);
  });

  it('skips cars with no position', () => {
    const standings = [row(1, 1), row(2, null), row(3, 2)];
    expect(resolveCars(ctx({ standings, playerIdx: 3 })).ahead).to.equal(1);
    expect(resolveCars(ctx({ standings, playerIdx: 1 })).behind).to.equal(3);
  });

  it('leaves ahead and behind empty when the player has no position', () => {
    const standings = [row(1, 1), row(2, null)];
    const r = resolveCars(ctx({ standings, playerIdx: 2 }));
    expect([r.player, r.ahead, r.behind]).to.deep.equal([2, null, null]);
  });

  it('finds the leader of the player class, not of the field', () => {
    const standings = [
      row(1, 1, 1, 'GTP'),
      row(2, 2, 1, 'GT3'),
      row(3, 3, 2, 'GT3'),
      row(4, 4, 3, 'GT3'),
    ];
    expect(resolveCars(ctx({ standings, playerIdx: 4 })).classLeader).to.equal(2);
    expect(resolveCars(ctx({ standings, playerIdx: 4 })).leader).to.equal(1);
  });

  it('has no class leader without a class', () => {
    const standings = [row(1, 1, 1, null), row(2, 2, 2, null)];
    expect(resolveCars(ctx({ standings, playerIdx: 2 })).classLeader).to.equal(null);
  });

  it('has no player alias when there is no player', () => {
    const r = resolveCars(ctx({ playerIdx: null }));
    expect([r.player, r.ahead, r.behind, r.classLeader]).to.deep.equal([null, null, null, null]);
  });
});

describe('resolveTargets', () => {
  it('gives car aliases a car target, and driver aliases the occupant', () => {
    const t = resolveTargets(ctx(), { source: 'laps' });
    expect(t.ahead).to.deep.equal({ kind: 'car', id: 11 });
    expect(t.current).to.deep.equal({ kind: 'driver', id: 'd12' });
    expect(t.cameraDriver).to.deep.equal({ kind: 'driver', id: 'd14' });
  });

  it('has no driver when nobody is in the car', () => {
    const t = resolveTargets(ctx({ occupant: () => null }), { source: 'laps' });
    expect(t.current).to.equal(null);
    expect(t.player).to.deep.equal({ kind: 'car', id: 12 });
  });

  it('answers the player alias with the driver for a source that has no car', () => {
    const t = resolveTargets(ctx(), { source: 'telemetry_samples' });
    expect(t.player).to.deep.equal({ kind: 'driver', id: 'd12' });
    expect([t.ahead, t.leader, t.camera]).to.deep.equal([null, null, null]);
  });
});

describe('neighbourCars', () => {
  it('takes two positions either side of the player, not the player', () => {
    expect(neighbourCars(ctx({ playerIdx: 12 }))).to.deep.equal([10, 11, 13, 14]);
    expect(neighbourCars(ctx({ playerIdx: 10 }))).to.deep.equal([11, 12]);
  });

  it('is empty without a ranked player', () => {
    expect(neighbourCars(ctx({ playerIdx: null }))).to.deep.equal([]);
  });
});
