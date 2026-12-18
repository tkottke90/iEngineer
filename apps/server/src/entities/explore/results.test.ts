import { expect } from 'chai';
import type { ExploreLimits } from '@iracing-engineer/types';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { BuiltExplore } from '../../utils/explore-query.utils.js';
import type { SessionTargets } from '../metrics/queries.js';
import { groupValue, sessionLabel, shapeResult, type ExploreLabels } from './results.js';

const LIMITS: ExploreLimits = {
  sampleRefetchMs: 10_000,
  maxSessions: 3,
  maxGroups: 2,
  maxLines: 20,
  defaultLines: 10,
  maxRows: 200,
  maxPoints: 3,
};
const TARGETS: SessionTargets = {
  cars: [
    { carIdx: 3, carNumber: '42', teamName: 'Apex', carClassId: 7, carClassName: 'GT3' },
    { carIdx: 5, carNumber: null, teamName: null, carClassId: null, carClassName: null },
  ],
  drivers: [{ driverId: '101', driverName: 'Jane Doe', carIdxs: [3] }],
};
const OTHER: SessionTargets = {
  cars: [{ carIdx: 3, carNumber: '9', teamName: 'Other', carClassId: 7, carClassName: 'GT3' }],
  drivers: [],
};
const LABELS: ExploreLabels = {
  targets: new Map([
    ['k1', TARGETS],
    ['k2', OTHER],
  ]),
  sessions: [
    { sessionKey: 'k1', trackName: 'Spa', startedAt: new Date('2026-12-17T20:00:00Z') },
    { sessionKey: 'k2', trackName: null, startedAt: new Date('2026-01-03T20:00:00Z') },
  ],
};
const built = (o: Partial<BuiltExplore>): BuiltExplore => ({
  text: '',
  values: [],
  shape: 'value',
  dimensions: [],
  limit: 1,
  ...o,
});

describe('sessionLabel', () => {
  it(`should name a session by its track and day ${TestTypes.UNIT}`, () => {
    expect(sessionLabel(LABELS.sessions[0], 'k1')).to.equal('Spa · 17 Dec');
  });

  it(`should name a session without a track by its day ${TestTypes.UNIT}`, () => {
    expect(sessionLabel(LABELS.sessions[1], 'k2')).to.equal('3 Jan');
  });

  it(`should fall back to the key when the session has no row ${TestTypes.UNIT}`, () => {
    expect(sessionLabel(undefined, 'k9')).to.equal('k9');
  });
});

describe('groupValue', () => {
  it(`should name a driver by name ${TestTypes.UNIT}`, () => {
    expect(groupValue('driver', '101', 'k1', LABELS)).to.deep.equal({
      dimension: 'driver',
      id: '101',
      label: 'Jane Doe',
    });
  });

  it(`should name an unknown driver by id ${TestTypes.UNIT}`, () => {
    expect(groupValue('driver', '999', 'k1', LABELS).label).to.equal('999');
  });

  it(`should name a car by number and team in its own session ${TestTypes.UNIT}`, () => {
    expect(groupValue('car', 3, 'k1', LABELS)).to.deep.equal({
      dimension: 'car',
      id: '3',
      label: '#42 Apex',
    });
    expect(groupValue('car', 3, 'k2', LABELS).label).to.equal('#9 Other');
  });

  it(`should name a car without a number by its index ${TestTypes.UNIT}`, () => {
    expect(groupValue('car', 5, 'k1', LABELS).label).to.equal('Car 5');
  });

  it(`should name a class by its name ${TestTypes.UNIT}`, () => {
    expect(groupValue('class', 7, 'k1', LABELS).label).to.equal('GT3');
  });

  it(`should name a missing class as no class ${TestTypes.UNIT}`, () => {
    expect(groupValue('class', null, 'k1', LABELS)).to.deep.equal({
      dimension: 'class',
      id: null,
      label: 'No class',
    });
  });

  it(`should name a stint by its number ${TestTypes.UNIT}`, () => {
    expect(groupValue('stint', 2, 'k1', LABELS).label).to.equal('Stint 2');
  });

  it(`should name a session by its track and day ${TestTypes.UNIT}`, () => {
    expect(groupValue('session', 'k1', 'k1', LABELS).label).to.equal('Spa · 17 Dec');
  });

  it(`should add the sub-session id when two sessions share a track and day ${TestTypes.UNIT}`, () => {
    const day = new Date('2026-12-17T20:00:00Z');
    const twin: ExploreLabels = {
      ...LABELS,
      sessions: [
        { sessionKey: '901:0', trackName: 'Spa', startedAt: day },
        { sessionKey: '902:0', trackName: 'Spa', startedAt: day },
      ],
    };
    expect(groupValue('session', '902:0', '902:0', twin).label).to.equal('Spa · 17 Dec · 902');
  });
});

describe('shapeResult', () => {
  it(`should give a value as a number from pg's numeric string ${TestTypes.UNIT}`, () => {
    expect(
      shapeResult(built({}), [{ value: '12.5', samples: '4' }], ['k1'], LABELS, LIMITS),
    ).to.deep.equal({
      shape: 'value',
      value: 12.5,
      samples: 4,
      cut: {},
    });
  });

  it(`should keep no data as null, never 0 ${TestTypes.UNIT}`, () => {
    expect(
      shapeResult(built({}), [{ value: null, samples: '0' }], ['k1'], LABELS, LIMITS),
    ).to.include({
      value: null,
      samples: 0,
    });
  });

  it(`should label rows and mark the cut when there were more groups ${TestTypes.UNIT}`, () => {
    const r = shapeResult(
      built({ shape: 'rows', dimensions: ['car'], limit: 1 }),
      [{ g0: 3, value: 90.1, samples: '5', total: '2' }],
      ['k1'],
      LABELS,
      LIMITS,
    );
    expect(r).to.deep.equal({
      shape: 'rows',
      rows: [
        { groups: [{ dimension: 'car', id: '3', label: '#42 Apex' }], value: 90.1, samples: 5 },
      ],
      cut: { rows: { shown: 1, total: 2 } },
    });
  });

  it(`should label a car by the row's session when comparing sessions ${TestTypes.UNIT}`, () => {
    const r = shapeResult(
      built({ shape: 'rows', dimensions: ['car', 'session'] }),
      [{ g0: 3, g1: 'k2', value: 1, samples: 1, total: 1 }],
      ['k1', 'k2'],
      LABELS,
      LIMITS,
    );
    expect(r.shape === 'rows' && r.rows[0].groups.map((g) => g.label)).to.deep.equal([
      '#9 Other',
      '3 Jan',
    ]);
  });

  it(`should give no cut when every group is shown ${TestTypes.UNIT}`, () => {
    const r = shapeResult(
      built({ shape: 'rows', dimensions: ['car'] }),
      [{ g0: 3, value: 1, samples: 1, total: '1' }],
      ['k1'],
      LABELS,
      LIMITS,
    );
    expect(r.cut).to.deep.equal({});
  });

  it(`should split series rows into lines by group, keeping null points as gaps ${TestTypes.UNIT}`, () => {
    const r = shapeResult(
      built({ shape: 'series', dimensions: ['car'], limit: 2 }),
      [
        { g0: 3, x: 1, y: 90, npoints: '2', groups: '3' },
        { g0: 3, x: 2, y: null, npoints: '2', groups: '3' },
        { g0: 5, x: 1, y: '91.5', npoints: '1', groups: '3' },
      ],
      ['k1'],
      LABELS,
      LIMITS,
    );
    expect(r).to.deep.equal({
      shape: 'series',
      series: [
        {
          groups: [{ dimension: 'car', id: '3', label: '#42 Apex' }],
          carIdx: 3,
          points: [
            { x: 1, y: 90 },
            { x: 2, y: null },
          ],
        },
        {
          groups: [{ dimension: 'car', id: '5', label: 'Car 5' }],
          carIdx: 5,
          points: [{ x: 1, y: 91.5 }],
        },
      ],
      cut: { lines: { shown: 2, total: 3 } },
    });
  });

  it(`should count the lines whose points were cut ${TestTypes.UNIT}`, () => {
    const r = shapeResult(
      built({ shape: 'series', dimensions: [] }),
      [1, 2, 3].map((x) => ({ x, y: 1, npoints: '5', groups: 1 })),
      ['k1'],
      LABELS,
      LIMITS,
    );
    expect(r.cut).to.deep.equal({ points: 1 });
  });

  it(`should turn a lap-distance bucket's number back into laps by its width ${TestTypes.UNIT}`, () => {
    const r = shapeResult(
      built({ shape: 'series', dimensions: [] }),
      [
        { x: 23, xw: 1, y: 2, npoints: '2', groups: 1 },
        { x: 12, xw: 2, y: 3, npoints: '2', groups: 1 },
      ],
      ['k1'],
      LABELS,
      LIMITS,
    );
    expect(r.shape === 'series' && r.series[0].points.map((p) => p.x)).to.deep.equal([2.3, 2.4]);
  });

  it(`should give a lap's flags and none for a clean lap ${TestTypes.UNIT}`, () => {
    const r = shapeResult(
      built({ shape: 'series', dimensions: [] }),
      [
        { x: 4, y: 100, fi: true, fo: false, fv: true, npoints: '2', groups: 1 },
        { x: 5, y: 92, fi: false, fo: false, fv: false, npoints: '2', groups: 1 },
      ],
      ['k1'],
      LABELS,
      LIMITS,
    );
    expect(r.shape === 'series' && r.series[0].points).to.deep.equal([
      { x: 4, y: 100, flags: ['in_lap', 'invalid'] },
      { x: 5, y: 92 },
    ]);
  });

  it(`should give no lines for an empty series ${TestTypes.UNIT}`, () => {
    expect(shapeResult(built({ shape: 'series' }), [], ['k1'], LABELS, LIMITS)).to.deep.equal({
      shape: 'series',
      series: [],
      cut: {},
    });
  });
});
