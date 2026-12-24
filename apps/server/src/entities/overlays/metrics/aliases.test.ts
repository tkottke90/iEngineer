// Ported from apps/hub-server/tests/unit/overlays/metrics/aliases.test.ts.
import { expect } from 'chai';
import { TestTypes } from '../../../../test/helpers/test-types.js';
import {
  neighbourCars,
  resolveCars,
  resolveTargets,
  targetKey,
  type AliasContext,
  type StandingRow,
} from './aliases.js';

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
  // Overall order: GT3 leader, GTP, GT3 (player), GTP, GT3.
  const multiclass = [
    row(1, 1, 1, 'GT3'),
    row(2, 2, 1, 'GTP'),
    row(3, 3, 2, 'GT3'),
    row(4, 4, 2, 'GTP'),
    row(5, 5, 3, 'GT3'),
  ];

  it(`should take class neighbours from the player's class only ${TestTypes.UNIT}`, () => {
    const r = resolveCars(ctx({ standings: multiclass, playerIdx: 3 }));

    expect([r.ahead, r.behind, r.classAhead, r.classBehind]).to.deep.equal([2, 4, 1, 5]);
  });

  it(`should have nobody ahead of a class leader or behind the last in class ${TestTypes.UNIT}`, () => {
    expect(resolveCars(ctx({ standings: multiclass, playerIdx: 2 })).classAhead).to.equal(null);
    expect(resolveCars(ctx({ standings: multiclass, playerIdx: 5 })).classBehind).to.equal(null);
  });

  it(`should have no class neighbours without a class name ${TestTypes.UNIT}`, () => {
    const standings = [row(1, 1, 1, null), row(2, 2, 2, null)];

    const r = resolveCars(ctx({ standings, playerIdx: 2 }));

    expect([r.classAhead, r.classBehind]).to.deep.equal([null, null]);
  });

  it(`should keep class neighbours warm beyond the overall radius ${TestTypes.UNIT}`, () => {
    const standings = [
      row(1, 1, 1, 'GT3'),
      row(2, 2, 1, 'GTP'),
      row(3, 3, 2, 'GTP'),
      row(4, 4, 3, 'GTP'),
      row(5, 5, 2, 'GT3'),
    ];

    expect(neighbourCars(ctx({ standings, playerIdx: 5 }))).to.include(1);
  });

  it(`finds the cars around the player, the leader and the camera ${TestTypes.UNIT}`, () => {
    expect(resolveCars(ctx())).to.deep.equal({
      player: 12,
      camera: 14,
      ahead: 11,
      behind: 13,
      leader: 10,
      classLeader: 10,
      classAhead: 11,
      classBehind: 13,
    });
  });

  it(`has nobody ahead of the leader or behind the last car ${TestTypes.UNIT}`, () => {
    expect(resolveCars(ctx({ playerIdx: 10 })).ahead).to.equal(null);
    expect(resolveCars(ctx({ playerIdx: 14 })).behind).to.equal(null);
  });

  it(`orders by position, whatever the order of the standings ${TestTypes.UNIT}`, () => {
    const standings = [row(1, 3), row(2, 1), row(3, 2)];
    const r = resolveCars(ctx({ standings, playerIdx: 3 }));
    expect([r.ahead, r.behind, r.leader]).to.deep.equal([2, 1, 2]);
  });

  it(`skips cars with no position ${TestTypes.UNIT}`, () => {
    const standings = [row(1, 1), row(2, null), row(3, 2)];
    expect(resolveCars(ctx({ standings, playerIdx: 3 })).ahead).to.equal(1);
    expect(resolveCars(ctx({ standings, playerIdx: 1 })).behind).to.equal(3);
  });

  it(`leaves ahead and behind empty when the player has no position ${TestTypes.UNIT}`, () => {
    const standings = [row(1, 1), row(2, null)];
    const r = resolveCars(ctx({ standings, playerIdx: 2 }));
    expect([r.player, r.ahead, r.behind]).to.deep.equal([2, null, null]);
  });

  it(`finds the leader of the player class, not of the field ${TestTypes.UNIT}`, () => {
    const standings = [
      row(1, 1, 1, 'GTP'),
      row(2, 2, 1, 'GT3'),
      row(3, 3, 2, 'GT3'),
      row(4, 4, 3, 'GT3'),
    ];
    expect(resolveCars(ctx({ standings, playerIdx: 4 })).classLeader).to.equal(2);
    expect(resolveCars(ctx({ standings, playerIdx: 4 })).leader).to.equal(1);
  });

  it(`has no class leader without a class ${TestTypes.UNIT}`, () => {
    const standings = [row(1, 1, 1, null), row(2, 2, 2, null)];
    expect(resolveCars(ctx({ standings, playerIdx: 2 })).classLeader).to.equal(null);
  });

  it(`has no player alias when there is no player ${TestTypes.UNIT}`, () => {
    const r = resolveCars(ctx({ playerIdx: null }));
    expect([r.player, r.ahead, r.behind, r.classLeader]).to.deep.equal([null, null, null, null]);
  });
});

describe('resolveTargets', () => {
  it(`gives car aliases a car target, and driver aliases the occupant ${TestTypes.UNIT}`, () => {
    const t = resolveTargets(ctx(), { source: 'laps' });
    expect(t.ahead).to.deep.equal({ kind: 'car', id: 11 });
    expect(t.current).to.deep.equal({ kind: 'driver', id: 'd12' });
    expect(t.cameraDriver).to.deep.equal({ kind: 'driver', id: 'd14' });
  });

  it(`gives the session alias the whole session, with no car or driver ${TestTypes.UNIT}`, () => {
    expect(resolveTargets(ctx(), { source: 'laps' }).session).to.deep.equal({ kind: 'session' });
    expect(resolveTargets(ctx(), { source: 'telemetry_samples' }).session).to.deep.equal({
      kind: 'session',
    });
  });

  it(`keys the session target apart from every car and driver ${TestTypes.UNIT}`, () => {
    expect(targetKey({ kind: 'session' })).to.equal('session|');
  });

  it(`has no driver when nobody is in the car ${TestTypes.UNIT}`, () => {
    const t = resolveTargets(ctx({ occupant: () => null }), { source: 'laps' });
    expect(t.current).to.equal(null);
    expect(t.player).to.deep.equal({ kind: 'car', id: 12 });
  });

  it(`answers the player alias with the driver for a source that has no car ${TestTypes.UNIT}`, () => {
    const t = resolveTargets(ctx(), { source: 'telemetry_samples' });
    expect(t.player).to.deep.equal({ kind: 'driver', id: 'd12' });
    expect([t.ahead, t.leader, t.camera]).to.deep.equal([null, null, null]);
  });
});

describe('neighbourCars', () => {
  it(`takes two positions either side of the player, not the player ${TestTypes.UNIT}`, () => {
    expect(neighbourCars(ctx({ playerIdx: 12 }))).to.deep.equal([10, 11, 13, 14]);
    expect(neighbourCars(ctx({ playerIdx: 10 }))).to.deep.equal([11, 12]);
  });

  it(`is empty without a ranked player ${TestTypes.UNIT}`, () => {
    expect(neighbourCars(ctx({ playerIdx: null }))).to.deep.equal([]);
  });
});
