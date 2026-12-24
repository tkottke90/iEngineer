import { expect } from 'chai';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { DriverView } from '@iracing-engineer/types';
import { TestTypes } from '../../../../test/helpers/test-types.js';
import { BUILTINS } from '../../metrics/builtins.js';
import { ChartService, type ChartServiceDeps, type ChartSource } from './chart-service.js';
import { valueFormat } from './format.js';
import { compareSvg, lineSvg, stintSvg } from './svg.js';

const SIZE = { width: 640, height: 240, title: 'T' };
const VIEWER = { userId: 1, ownerId: 1 };
const QUERY = { metric: 'stint_avg', who: 'player,classAhead' };

const car = (carIdx: number, position: number, name: string) =>
  ({
    carIdx,
    position,
    classPosition: position,
    className: 'GT3',
    name,
    abbrevName: null,
  }) as DriverView;

const SOURCE: ChartSource = {
  sessionKey: '1:0',
  standings: [car(4, 1, 'Rival <&>'), car(5, 2, 'Me')],
  playerIdx: 5,
  cameraIdx: 5,
  occupant: () => null,
  cars: 'all',
};

function service(over: Partial<ChartServiceDeps> = {}): ChartService {
  return new ChartService({
    source: async () => SOURCE,
    metrics: async () =>
      BUILTINS.map((b, id) => ({
        id,
        slug: b.slug,
        name: b.name,
        definition: b.definition,
        stamp: new Date(0),
      })) as never,
    value: async (_k, _d, t) => ({
      value: t.carIdx === 5 ? 92.41 : 92.18,
      samples: 3,
      partial: false,
      status: 'ok',
    }),
    series: async () => ({
      points: [
        { x: 1, y: 92.5, driverId: 'a' },
        { x: 2, y: 93, driverId: 'b' },
      ],
      partial: true,
      status: 'ok',
    }),
    driverNames: async () =>
      new Map([
        ['a', 'Ann'],
        ['b', 'Bo'],
      ]),
    logger: { warn: () => {} } as unknown as NamespacedLogger,
    ...over,
  });
}

describe('overlay chart drawing', () => {
  it(`should show each lap time and the gap to the first ${TestTypes.UNIT}`, () => {
    const svg = compareSvg(
      [
        { label: 'You', name: 'Me', seconds: 92.41 },
        { label: 'Ahead', name: 'Them', seconds: 92.18 },
      ],
      SIZE,
    );

    expect(svg).to.include('1:32.410').and.include('1:32.180').and.include('-0.23');
    expect(svg).to.include('faster');
  });

  it(`should show a dash for an entry with no data ${TestTypes.UNIT}`, () => {
    const svg = compareSvg(
      [
        { label: 'You', name: 'Me', seconds: 92 },
        { label: 'Ahead', name: 'Them', seconds: null },
      ],
      SIZE,
    );

    expect(svg).to.include('>—<').and.not.include('NaN');
  });

  it(`should draw a dead heat without dividing by zero ${TestTypes.UNIT}`, () => {
    const row = { label: 'You', name: 'Me', seconds: 92 };

    expect(compareSvg([row, row], SIZE)).to.not.include('NaN');
  });

  it(`should keep only the newest 12 stints ${TestTypes.UNIT}`, () => {
    const points = Array.from({ length: 14 }, (_, i) => ({
      stint: i + 1,
      driverId: 'a',
      seconds: 92,
      open: false,
    }));

    const svg = stintSvg(points, new Map(), SIZE);

    expect(svg).to.include('>S14<').and.include('>S3<').and.not.include('>S2<');
  });
});

describe('ChartService', () => {
  it(`should compare the player with the class car ahead, escaping names ${TestTypes.ORCHESTRATION}`, async () => {
    const svg = await service().render('compare', QUERY, VIEWER);

    expect(svg).to.include('Rival &lt;&amp;&gt;').and.include('-0.23');
  });

  it(`should label rows by class position against a class rival, else by overall ${TestTypes.ORCHESTRATION}`, async () => {
    // Overall P7 and P9; first and second in class.
    const standings = [
      { ...car(4, 7, 'Rival'), classPosition: 1 },
      { ...car(5, 9, 'Me'), classPosition: 2 },
    ];
    const multiclass = service({ source: async () => ({ ...SOURCE, standings }) });

    const inClass = await multiclass.render('compare', QUERY, VIEWER);
    const overall = await multiclass.render('compare', { ...QUERY, who: 'player,ahead' }, VIEWER);

    expect(inClass).to.include('>P2<').and.include('>P1<').and.not.include('>You<');
    expect(overall).to.include('>P9<').and.include('>P7<');
  });

  it(`should mark the stint in progress and name its drivers ${TestTypes.ORCHESTRATION}`, async () => {
    const svg = await service().render('stint', { metric: 'avg_by_stint' }, VIEWER);

    expect(svg).to.include('S2 (now)').and.include('>Ann<').and.include('>Bo<');
  });

  it(`should draw sample data without reading anything ${TestTypes.ORCHESTRATION}`, async () => {
    const offline = service({ source: async () => Promise.reject(new Error('no')) });

    const svg = await offline.render('compare', { ...QUERY, source: 'sample' }, VIEWER);

    expect(svg).to.include('M. Rossi');
  });

  const cases: [string, Record<string, string>, Partial<ChartServiceDeps>, string][] = [
    ['there is no live session', QUERY, { source: async () => null }, 'No live session'],
    ['the metric is unknown', { ...QUERY, metric: 'nope' }, {}, 'Unknown metric: nope'],
    ['the metric is a series', { ...QUERY, metric: 'avg_by_stint' }, {}, 'is a series'],
    ['the metric is not a lap time', { ...QUERY, metric: 'pit_time' }, {}, 'not a lap time'],
    [
      'an alias is unknown',
      { ...QUERY, who: 'player,<x>' },
      {},
      'Unknown car or driver: &lt;x&gt;',
    ],
    ['only one entry is asked for', { ...QUERY, who: 'player' }, {}, 'two to four'],
    ['nobody is ahead in class', { ...QUERY, who: 'player,classBehind' }, {}, 'Nobody to show'],
    [
      'the database fails',
      QUERY,
      { value: async () => Promise.reject(new Error('down')) },
      'Chart unavailable',
    ],
  ];
  for (const [when, query, deps, message] of cases) {
    it(`should draw a placeholder when ${when} ${TestTypes.ORCHESTRATION}`, async () => {
      const svg = await service(deps).render('compare', query, VIEWER);

      expect(svg)
        .to.match(/^<svg /)
        .and.include(message);
    });
  }
});

describe('line graphs', () => {
  const axes = { x: 'L' as const, last: 20, format: String, minPad: 0.25, faster: false };
  const line = (...xs: number[]) => ({
    label: 'P1',
    points: xs.map((x) => ({ x, y: 90 + x / 10 })),
    partial: false,
  });
  /** How many strokes each path starts, and how many points it joins to the one before. */
  const strokes = (svg: string) => {
    const d = /<path d="([^"]*)"/.exec(svg)![1];
    return [d.split('M').length - 1, d.split('L').length - 1];
  };

  it(`should break the line at a missing lap ${TestTypes.UNIT}`, () => {
    expect(strokes(lineSvg([line(1, 2, 4, 5)], axes, SIZE))).to.deep.equal([2, 2]);
  });

  it(`should keep only the newest numbers, shared by every line ${TestTypes.UNIT}`, () => {
    const svg = lineSvg([line(1, 2, 3, 4, 5), line(1, 2)], { ...axes, last: 3 }, SIZE);

    expect(svg).to.include('>L3<').and.include('>L5<').and.not.include('>L2<');
    expect(svg).to.include('P1 · no data');
  });

  it(`should write each unit its own way ${TestTypes.UNIT}`, () => {
    const lap = BUILTINS[0].definition;
    const of = (over: object, v: number) => valueFormat({ ...lap, ...over }).format(v);

    expect([
      of({}, 92.45),
      of({ aggregation: 'stddev' }, 0.4),
      of({ aggregation: 'count' }, 3),
      of({ field: 'fuel_used' }, 2.5),
      of({ source: 'stints', field: 'duration' }, 3725),
    ]).to.deep.equal(['1:32.450', '0.40 s', '3', '2.50 L', '1:02:05']);
  });

  it(`should draw the player's series under the metric's name by default ${TestTypes.ORCHESTRATION}`, async () => {
    const svg = await service().render('line', { metric: 'avg_by_stint' }, VIEWER);

    expect(svg).to.include('AVERAGE BY STINT').and.include('P2 Me').and.include('>S2<');
  });

  it(`should name an entry with nobody in it ${TestTypes.ORCHESTRATION}`, async () => {
    const svg = await service().render(
      'line',
      { metric: 'avg_by_stint', who: 'player,classBehind' },
      VIEWER,
    );

    expect(svg).to.include('classBehind · no data');
  });

  it(`should refuse a metric that is not a series ${TestTypes.ORCHESTRATION}`, async () => {
    const svg = await service().render('line', { metric: 'stint_avg' }, VIEWER);

    expect(svg).to.include('stint_avg is not a series');
  });

  it(`should draw sample lines with no session ${TestTypes.ORCHESTRATION}`, async () => {
    const svg = await service({ source: async () => null }).render(
      'line',
      { metric: 'anything', source: 'sample' },
      VIEWER,
    );

    expect(svg).to.include('<path ').and.include('A. Rivera');
  });
});

describe('legend position', () => {
  const series = [{ label: 'P1 Ann', points: [{ x: 1, y: 90 }], partial: false }];
  const axes = { x: 'L' as const, last: 20, format: String, minPad: 0.25, faster: false };
  const stint = [{ stint: 1, driverId: 'a', seconds: 92, open: false }];
  /** Where the legend's name is written, and where the plot starts and ends. */
  const layout = (svg: string) => {
    const name = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>(?:P1 )?Ann</.exec(svg)!;
    const grid = /<line x1="([\d.]+)" y1="[\d.]+" x2="([\d.]+)"/.exec(svg)!;
    return { x: +name[1], y: +name[2], left: +grid[1], right: +grid[2] };
  };
  const size = { width: 800, height: 360, title: 'T' };
  const charts = {
    line: (legend: 'above' | 'below' | 'left' | 'right') =>
      lineSvg(series, axes, { ...size, legend }),
    stint: (legend: 'above' | 'below' | 'left' | 'right') =>
      stintSvg(stint, new Map([['a', 'Ann']]), { ...size, legend }),
  };

  for (const [kind, draw] of Object.entries(charts)) {
    it(`should put the ${kind} chart's legend on the side asked for ${TestTypes.UNIT}`, () => {
      const [above, below, left, right] = (['above', 'below', 'left', 'right'] as const).map((p) =>
        layout(draw(p)),
      );

      expect(above.y).to.be.lessThan(60);
      expect(below.y).to.be.greaterThan(330);
      expect(left.x).to.be.lessThan(left.left);
      expect(right.x).to.be.greaterThan(right.right);
    });
  }

  it(`should leave clear space between a row legend and the plot ${TestTypes.UNIT}`, () => {
    const edges = (legend: 'above' | 'below') => {
      const svg = charts.line(legend);
      const ys = [...svg.matchAll(/<line x1="[\d.]+" y1="([\d.]+)"/g)].map((m) => +m[1]);
      return { legend: layout(svg).y, top: Math.min(...ys), bottom: Math.max(...ys) };
    };

    const above = edges('above');
    const below = edges('below');

    expect(above.top - above.legend).to.be.at.least(30);
    // The x labels sit 20 under the plot.
    expect(below.legend - (below.bottom + 20)).to.be.at.least(30);
  });

  it(`should say what it takes when the position is unknown ${TestTypes.ORCHESTRATION}`, async () => {
    const svg = await service().render('line', { metric: 'avg_by_stint', legend: 'top' }, VIEWER);

    expect(svg).to.include('legend must be above, below, left, right');
  });
});
