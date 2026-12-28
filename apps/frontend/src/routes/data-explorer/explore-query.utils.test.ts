import type { ExploreQuery } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '@/testing/explore';
import {
  DEFAULT_QUERY,
  EXAMPLES,
  aggregateLabel,
  axisName,
  decodeQuery,
  EXAMPLE_GROUPS,
  flagsApply,
  layersLabel,
  markersApply,
  parseFlags,
  pickName,
  encodeQuery,
  exampleQuery,
  filterChips,
  groupsOf,
  parseView,
  prune,
  saveRefusal,
  sessionName,
  sessionNames,
  sessionsLabel,
  shapeOf,
  sourceOf,
  viewOf,
  viewsFor,
  chartTitle,
  parseYRange,
} from './explore-query.utils';

const q = (over: Partial<ExploreQuery>): ExploreQuery => ({ ...DEFAULT_QUERY, ...over });

describe('encodeQuery / decodeQuery', () => {
  it('round-trips a full query', () => {
    const query = q({
      sessions: ['a', 'b'],
      groupBy: ['driver'],
      axis: 'lap',
      rolling: 3,
      topK: { k: 5, order: 'asc' },
    });
    expect(decodeQuery(encodeQuery(query))).toEqual(query);
  });

  it('gives null for no query', () => {
    expect(decodeQuery(undefined)).toBeNull();
  });

  it('gives null for text that is not JSON', () => {
    expect(decodeQuery('{nope')).toBeNull();
  });

  it('gives null for JSON that is not a query', () => {
    expect(decodeQuery('[1,2]')).toBeNull();
    expect(decodeQuery('{"source":"users","field":"x","aggregation":"avg"}')).toBeNull();
  });

  it('fills the lists and the window a hand-written URL leaves out', () => {
    expect(decodeQuery('{"source":"laps","field":"lap_time","aggregation":"avg"}')).toEqual({
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      sessions: [],
      filter: {},
      window: { kind: 'all' },
      groupBy: [],
    });
  });
});

describe('parseView', () => {
  it('reads a view name', () => {
    expect(parseView('bars')).toBe('bars');
  });

  it('gives null for anything else', () => {
    expect(parseView('pie')).toBeNull();
    expect(parseView(undefined)).toBeNull();
  });
});

describe('shapes and views', () => {
  it('is one value with no group and no axis', () => {
    expect(shapeOf(DEFAULT_QUERY)).toBe('value');
  });

  it('is rows with a group', () => {
    expect(shapeOf(q({ groupBy: ['driver'] }))).toBe('rows');
  });

  it('is rows when comparing sessions, the session being a group', () => {
    expect(shapeOf(q({ sessions: ['a', 'b'] }))).toBe('rows');
    expect(groupsOf(q({ sessions: ['a', 'b'], groupBy: ['driver'] }))).toEqual([
      'driver',
      'session',
    ]);
  });

  it('is a series with an axis', () => {
    expect(shapeOf(q({ axis: 'lap', groupBy: ['driver'] }))).toBe('series');
  });

  it('offers a stat for a value, a table or bars for rows, and lines for a series', () => {
    expect(viewsFor('value')).toEqual(['stat']);
    expect(viewsFor('rows')).toEqual(['table', 'bars']);
    expect(viewsFor('series')).toEqual(['lines']);
  });

  it('keeps a chosen view the shape allows, else the default', () => {
    expect(viewOf('rows', 'bars')).toBe('bars');
    expect(viewOf('series', 'bars')).toBe('lines');
    expect(viewOf('rows', null)).toBe('table');
  });
});

describe('prune', () => {
  it('falls back to the new source first field and an aggregation it offers', () => {
    const next = prune(q({ source: 'telemetry_samples', aggregation: 'sum' }), CATALOGUE);
    expect(next).toMatchObject({ source: 'telemetry_samples', field: 'speed', aggregation: 'avg' });
  });

  it('drops the filters, groups and axis the new source lacks', () => {
    const next = prune(
      q({
        source: 'telemetry_samples',
        field: 'speed',
        filter: { cars: [3], driverId: 'a' },
        groupBy: ['car'],
        axis: 'stint',
      }),
      CATALOGUE,
    );
    expect(next.filter).toEqual({ driverId: 'a' });
    expect(next.groupBy).toEqual([]);
    expect(next.axis).toBeUndefined();
  });

  it('drops rolling and cumulative with the axis', () => {
    expect(prune(q({ rolling: 3 }), CATALOGUE).rolling).toBeUndefined();
    expect(prune(q({ cumulative: true }), CATALOGUE).cumulative).toBeUndefined();
  });

  it('drops topK without a group', () => {
    expect(prune(q({ topK: { k: 3, order: 'desc' } }), CATALOGUE).topK).toBeUndefined();
  });

  it('gives a percentile a p and takes it from any other aggregation', () => {
    expect(prune(q({ aggregation: 'percentile' }), CATALOGUE).p).toBe(0.9);
    expect(prune(q({ p: 0.5 }), CATALOGUE).p).toBeUndefined();
  });

  it('makes room for the session group when sessions are compared', () => {
    const next = prune(q({ sessions: ['a', 'b'], groupBy: ['driver', 'car'] }), CATALOGUE);
    expect(next.groupBy).toEqual(['driver']);
  });

  it('drops the stint filter under the last-stint window', () => {
    expect(
      prune(q({ filter: { stint: 2 }, window: { kind: 'lastStint' } }), CATALOGUE).filter,
    ).toEqual({});
  });

  it('keeps an explicit null filter, which the server reads as any', () => {
    expect(prune(q({ filter: { validForPace: null } }), CATALOGUE).filter).toEqual({
      validForPace: null,
    });
  });
});

describe('EXAMPLES', () => {
  it.each(EXAMPLES.map((e) => [e.name, e] as const))(
    '%s uses only what the catalogue offers',
    (_, example) => {
      const query = exampleQuery(example, [], CATALOGUE);
      const source = sourceOf(CATALOGUE, query.source)!;
      const field = source.fields.find((f) => f.name === query.field)!;
      expect(field.aggregations).toContain(query.aggregation);
      expect(query).toEqual(prune(query, CATALOGUE));
    },
  );

  it('runs an example over the sessions already chosen', () => {
    expect(exampleQuery(EXAMPLES[0], ['a'], CATALOGUE).sessions).toEqual(['a']);
  });
});

describe('labels', () => {
  it('names a session by track and day', () => {
    expect(
      sessionName({ sessionKey: 'k', trackName: 'Spa', startedAt: '2026-12-17T20:00:00Z' }),
    ).toBe('Spa · 17 Dec');
  });

  it("tells a weekend's sessions apart by type, leaving an unknown one out", () => {
    const at = { trackName: 'Spa', startedAt: '2026-12-17T20:00:00Z' };
    const names = sessionNames([
      { ...at, sessionKey: '901:0', sessionType: 'Practice' },
      { ...at, sessionKey: '901:2', sessionType: 'Race' },
      { ...at, sessionKey: '902:0', sessionType: 'Unknown' },
    ]);
    expect([...names.values()]).toEqual([
      'Spa · 17 Dec · Practice',
      'Spa · 17 Dec · Race',
      'Spa · 17 Dec',
    ]);
  });

  it('adds the sub-session id to sessions sharing a track and day', () => {
    const day = '2026-12-17T20:00:00Z';
    const names = sessionNames([
      { sessionKey: '901:0', trackName: 'Spa', startedAt: day },
      { sessionKey: '902:0', trackName: 'Spa', startedAt: day },
      { sessionKey: '903:0', trackName: 'Monza', startedAt: day },
    ]);
    expect([...names.values()]).toEqual([
      'Spa · 17 Dec · 901',
      'Spa · 17 Dec · 902',
      'Monza · 17 Dec',
    ]);
  });

  it('names the sessions chip', () => {
    expect(sessionsLabel(DEFAULT_QUERY, [])).toBe('newest session');
    expect(sessionsLabel(q({ sessions: ['a', 'b'] }), [])).toBe('2 sessions');
    expect(
      sessionsLabel(q({ sessions: ['k'] }), [
        { sessionKey: 'k', trackName: 'Spa', startedAt: '2026-12-17T20:00:00Z' },
      ]),
    ).toBe('Spa · 17 Dec');
  });

  it('names a chip per filter and the window', () => {
    expect(
      filterChips(
        q({
          filter: { validForPace: true, validForFuel: false, cars: ['player', 3] },
          window: { kind: 'lastN', n: 5 },
        }),
      ),
    ).toEqual([
      { key: 'validForPace', label: 'valid for pace' },
      { key: 'validForFuel', label: 'not valid for fuel' },
      { key: 'cars', label: 'cars: you, car 3' },
      { key: 'window', label: 'last 5' },
    ]);
  });

  it('shows no chip for an explicit any', () => {
    expect(filterChips(q({ filter: { validForPace: null } }))).toEqual([]);
  });

  it('names the aggregate chip with what applies', () => {
    expect(aggregateLabel(q({ aggregation: 'percentile', p: 0.9 }))).toBe('p90');
    expect(
      aggregateLabel(
        q({ axis: 'lap', rolling: 3, groupBy: ['car'], topK: { k: 5, order: 'asc' } }),
      ),
    ).toBe('avg · rolling 3 · lowest 5');
  });
});

describe('saveRefusal', () => {
  it('lets a query along the lap axis be saved', () => {
    expect(saveRefusal(q({ axis: 'lap' }))).toBeNull();
  });

  it('refuses a grouped query', () => {
    expect(saveRefusal(q({ groupBy: ['driver'] }))).toBe("Grouped queries can't be saved yet");
  });

  it('refuses the axes a metric does not have', () => {
    expect(saveRefusal(q({ axis: 'lapInStint' }))).toBe("This axis can't be used in a metric yet");
    expect(saveRefusal(q({ axis: 'lapDistance' }))).toBe("This axis can't be used in a metric yet");
  });
});

describe('axisName', () => {
  it('names the new axes in words', () => {
    expect(axisName('lapInStint')).toBe('lap in stint');
    expect(axisName('driverStint')).toBe('driver stint');
    expect(axisName('lapDistance')).toBe('lap distance');
  });
});

describe('live charts', () => {
  it('keeps markers and a reference the query allows through prune', () => {
    const next = prune(
      q({ axis: 'lap', groupBy: ['car'], markers: ['pits'], reference: { aggregation: 'avg' } }),
      CATALOGUE,
    );
    expect(next.markers).toEqual(['pits']);
    expect(next.reference).toEqual({ aggregation: 'avg' });
  });

  it('keeps relativeTo with a relative pick in one session, and drops it otherwise', () => {
    expect(prune(q({ filter: { cars: ['ahead'] }, relativeTo: 7 }), CATALOGUE).relativeTo).toBe(7);
    expect(
      prune(q({ filter: { cars: [3] }, relativeTo: 7 }), CATALOGUE).relativeTo,
    ).toBeUndefined();
    expect(
      prune(q({ sessions: ['a', 'b'], filter: { cars: ['ahead'] }, relativeTo: 7 }), CATALOGUE)
        .relativeTo,
    ).toBeUndefined();
  });

  it('drops markers without car lines and a reference without an axis', () => {
    const next = prune(q({ markers: ['pits'], reference: { aggregation: 'avg' } }), CATALOGUE);
    expect(next.markers).toBeUndefined();
    expect(next.reference).toBeUndefined();
  });

  it('keeps only the relative picks over several sessions', () => {
    expect(
      prune(q({ sessions: ['a', 'b'], filter: { cars: ['player', 7] } }), CATALOGUE).filter.cars,
    ).toEqual(['player']);
    expect(
      prune(q({ sessions: ['a', 'b'], filter: { cars: [7] } }), CATALOGUE).filter.cars,
    ).toBeUndefined();
  });

  it('puts markers on car lines along the lap or the lap distance only', () => {
    expect(markersApply(q({ axis: 'lap', groupBy: ['car'] }))).toBe(true);
    expect(markersApply(q({ axis: 'lapDistance', filter: { cars: ['player'] } }))).toBe(true);
    expect(markersApply(q({ axis: 'lapInStint', groupBy: ['car'] }))).toBe(false);
    expect(markersApply(q({ axis: 'lap', groupBy: ['driver'] }))).toBe(false);
  });

  it('flags single laps of one car, never mixed ones', () => {
    expect(flagsApply(q({ axis: 'lap', groupBy: ['car'] }))).toBe(true);
    expect(flagsApply(q({ axis: 'lapInStint', filter: { cars: ['player'] } }))).toBe(true);
    expect(flagsApply(q({ axis: 'lap', groupBy: ['car'], rolling: 3 }))).toBe(false);
    expect(flagsApply(q({ axis: 'lap' }))).toBe(false);
  });

  it('reads hollow flags from the URL, and hides them otherwise', () => {
    expect(parseFlags('hollow')).toBe('hollow');
    expect(parseFlags(undefined)).toBe('hide');
    expect(parseFlags('x')).toBe('hide');
  });

  it('names a pick, a car by its number when known', () => {
    expect(pickName('player')).toBe('you');
    expect(pickName('classLeader')).toBe('class leader');
    expect(pickName(3, () => '23')).toBe('#23');
    expect(pickName(3, () => null)).toBe('car 3');
  });

  it('labels the cars chip with car numbers', () => {
    expect(filterChips(q({ filter: { cars: ['ahead', 3] } }), () => '23')).toEqual([
      { key: 'cars', label: 'cars: ahead, #23' },
    ]);
  });

  it('labels the layers chip', () => {
    expect(layersLabel(q({ markers: ['pits'], reference: { aggregation: 'avg' } }))).toBe(
      'pits · avg line',
    );
    expect(layersLabel(q({}))).toBe('none');
  });

  it('groups the examples, the hub charts under Live race', () => {
    expect(EXAMPLE_GROUPS.map((g) => g.label)).toEqual(['Comparisons', 'Live race']);
    expect(EXAMPLE_GROUPS[1].examples.map((x) => x.name)).toEqual([
      'Gap to the car ahead',
      'Position battle',
      'Stints compared',
      "Who's fading",
      'Driver pace',
    ]);
  });
});

describe('chartTitle', () => {
  const query = {
    source: 'laps',
    field: 'lap_time',
    aggregation: 'avg',
    sessions: ['1:0'],
    filter: { validForPace: true, cars: ['player'] },
    window: { kind: 'all' },
    groupBy: ['driver'],
    axis: 'driverStint',
  } satisfies Parameters<typeof chartTitle>[0];
  const sessions = [
    { sessionKey: '1:0', trackName: 'Spa', startedAt: '2026-12-17T10:00:00Z' },
  ] as Parameters<typeof chartTitle>[2];

  it('says what is measured, then over what', () => {
    expect(chartTitle(query, ['1:0'], sessions)).toEqual({
      title: 'Average lap time per driver stint, by driver',
      subtitle: 'Spa · 17 Dec · Your car · Valid-for-pace laps',
    });
  });

  it('names no aggregation when each point is one lap', () => {
    expect(chartTitle({ ...query, axis: 'lap' }, ['1:0'], sessions).title).toBe(
      'Lap time per lap, by driver',
    );
    expect(chartTitle({ ...query, axis: 'lap', rolling: 5 }, ['1:0'], sessions).title).toBe(
      'Average lap time per lap, by driver',
    );
  });

  it('words a percentile and the pace filter the server adds by itself', () => {
    const { title, subtitle } = chartTitle(
      { ...query, aggregation: 'percentile', p: 0.9, filter: {}, groupBy: [], axis: undefined },
      ['1:0'],
      sessions,
    );
    expect(title).toBe('90th percentile lap time');
    expect(subtitle).toBe('Spa · 17 Dec · Valid-for-pace laps');
  });
});

describe('parseYRange', () => {
  it.each([
    ['90,100', [90, 100]],
    ['100,90', null],
    [',100', null],
    ['a,b', null],
    [undefined, null],
  ])('reads %s', (raw, range) => {
    expect(parseYRange(raw)).toEqual(range);
  });
});
