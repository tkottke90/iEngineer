import { OVERLAY_FIELDS, type OverlayField } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import {
  aliasesFor,
  buildFieldTree,
  comparisonSnippet,
  fieldMatches,
  fieldSnippet,
  formatMetric,
  formatValue,
  loopSnippet,
  metricSnippet,
  styleAssetSnippet,
  teammatesSnippet,
  valueAt,
} from './references.utils';

const field = (path: string, type: OverlayField['type'] = 'number'): OverlayField => ({
  path,
  type,
  nullable: false,
  description: `${path} desc`,
});

describe('valueAt', () => {
  const data = {
    meta: { dataVersion: 3 },
    standings: [{ name: 'Hansen' }, { name: 'Kato' }],
    race: null,
  };

  it('reads a nested value', () => {
    expect(valueAt(data, 'meta.dataVersion')).toBe(3);
  });

  it("reads a list's first item", () => {
    expect(valueAt(data, 'standings[].name')).toBe('Hansen');
  });

  it('stops at null', () => {
    expect(valueAt(data, 'race.lap')).toBeNull();
  });

  it('is undefined for a path the data does not have', () => {
    expect(valueAt(data, 'session.track')).toBeUndefined();
  });
});

describe('formatValue', () => {
  it.each([
    [undefined, ''],
    [null, 'null'],
    [1.23456, '1.235'],
    [12, '12'],
    ['Spa', '"Spa"'],
    [true, 'true'],
    [[1, 2, 3], '3 items'],
    [[1], '1 item'],
    [{ a: 1 }, '{…}'],
  ])('%j → %j', (v, text) => {
    expect(formatValue(v)).toBe(text);
  });
});

describe('snippets', () => {
  it('inserts an expression for a plain field', () => {
    expect(fieldSnippet(field('meta.dataVersion'))).toBe('{{ meta.dataVersion }}');
  });

  it('inserts a loop over the standings for a driver field', () => {
    expect(fieldSnippet(field('standings[].name', 'string'))).toBe(
      '{% for d in standings %}{{ d.name }}{% endfor %}',
    );
  });

  it('names a battle b', () => {
    expect(fieldSnippet(field('battles[].gap'))).toBe(
      '{% for b in battles %}{{ b.gap }}{% endfor %}',
    );
  });

  it("gives a list's own loop an empty body", () => {
    expect(loopSnippet('standings')).toBe('{% for d in standings %}\n  {{ d }}\n{% endfor %}');
  });
});

describe('buildFieldTree', () => {
  it('nests the catalogue by path, lists named with []', () => {
    const tree = buildFieldTree([
      field('meta', 'object'),
      field('meta.dataVersion'),
      field('standings', 'array'),
      field('standings[].name', 'string'),
    ]);
    expect(tree.map((n) => [n.name, n.children.map((c) => c.name)])).toEqual([
      ['meta', ['dataVersion']],
      ['standings[]', ['name']],
    ]);
  });

  it('keeps a field whose parent is missing at the top', () => {
    expect(buildFieldTree([field('orphan.value')]).map((n) => n.name)).toEqual(['value']);
  });

  it('places every catalogue field', () => {
    const count = (nodes: ReturnType<typeof buildFieldTree>): number =>
      nodes.reduce((n, c) => n + 1 + count(c.children), 0);
    expect(count(buildFieldTree(OVERLAY_FIELDS))).toBe(OVERLAY_FIELDS.length);
  });
});

describe('fieldMatches', () => {
  const [meta] = buildFieldTree([field('meta', 'object'), field('meta.dataVersion')]);

  it('matches a branch through a child', () => {
    expect(fieldMatches(meta, 'dataversion')).toBe(true);
  });

  it('matches a description', () => {
    expect(fieldMatches(meta, 'meta.dataversion desc')).toBe(true);
  });

  it('does not match what is not there', () => {
    expect(fieldMatches(meta, 'fuel')).toBe(false);
  });
});

describe('metrics', () => {
  const metric = { slug: 'best_lap', name: 'Best lap', series: false, playerOnly: false };

  it('offers every car and driver alias', () => {
    expect(aliasesFor(metric)).toEqual([
      'player',
      'camera',
      'ahead',
      'behind',
      'leader',
      'classLeader',
      'classAhead',
      'classBehind',
      'current',
      'cameraDriver',
      'session',
    ]);
  });

  it('offers only the player and the current driver for a telemetry-sample metric', () => {
    expect(aliasesFor({ ...metric, playerOnly: true })).toEqual(['player', 'current', 'session']);
  });

  it('inserts a value, or the points of a series', () => {
    expect(metricSnippet('best_lap', 'ahead', false)).toBe('{{ metrics.best_lap.ahead.value }}');
    expect(metricSnippet('trace', 'player', true)).toBe('{{ metrics.trace.player.points }}');
  });

  it('loops over teammates', () => {
    expect(teammatesSnippet('stint_avg', false)).toBe(
      '{% for t in metrics.stint_avg.teammates %}{{ t.driver.name }}: {{ t.value }}\n{% endfor %}',
    );
  });

  it('compares the player with the car ahead without printing a wrong number', () => {
    expect(comparisonSnippet('best_lap')).toBe(
      '{% if metrics.best_lap.player.value is number and metrics.best_lap.ahead.value is number %}' +
        '{{ (metrics.best_lap.player.value - metrics.best_lap.ahead.value) | round(3) }}{% else %}—{% endif %}',
    );
  });

  it.each([
    [undefined, false, ''],
    [null, false, '—'],
    [{ status: 'ok', value: 92.34567 }, false, '92.346'],
    [{ status: 'no data', value: null }, false, 'no data'],
    [{ status: 'ok', points: [1, 2, 3] }, true, '3 pts'],
  ])('shows %j as %j', (entry, series, text) => {
    expect(formatMetric(entry, series)).toBe(text);
  });
});

describe('styleAssetSnippet', () => {
  const URL = '_style/';
  it.each([
    ['an image into a template', 'logo.svg', 'index.njk', `<img src="${URL}logo.svg" alt="logo">`],
    [
      'a PNG into a partial in a folder',
      'img/bg.png',
      'partials/row.html',
      `<img src="${URL}img/bg.png" alt="bg">`,
    ],
    [
      'a stylesheet into a template',
      'fonts.css',
      'index.njk',
      `<link rel="stylesheet" href="${URL}fonts.css">`,
    ],
    [
      'a font into a template',
      'fonts/orbitron.woff2',
      'index.njk',
      `<style>@font-face { font-family: "orbitron"; src: url("${URL}fonts/orbitron.woff2") format("woff2"); }</style>`,
    ],
    ['an image into CSS', 'logo.svg', 'style.css', `url("${URL}logo.svg")`],
    ['an image into CSS one folder down', 'logo.svg', 'css/extra.css', `url("../${URL}logo.svg")`],
    ['an image into CSS two folders down', 'logo.svg', 'a/b/c.css', `url("../../${URL}logo.svg")`],
    ['a stylesheet into CSS', 'fonts.css', 'style.css', `@import url("${URL}fonts.css");`],
    [
      'a font into CSS',
      'fonts/orbitron.woff2',
      'style.css',
      `@font-face { font-family: "orbitron"; src: url("${URL}fonts/orbitron.woff2") format("woff2"); }`,
    ],
    ['an image into a script', 'logo.svg', 'script.js', `"${URL}logo.svg"`],
    [
      'an image into a script in a folder, which resolves against the page',
      'logo.svg',
      'js/app.js',
      `"${URL}logo.svg"`,
    ],
    ['a font into JSON', 'fonts/orbitron.woff2', 'data.json', `"${URL}fonts/orbitron.woff2"`],
  ])('%s', (_what, asset, target, snippet) => {
    expect(styleAssetSnippet(asset, target)).toBe(snippet);
  });
});
