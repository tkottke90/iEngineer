// Template utilities for the overlay editor's Utility tab and its autocomplete
// (Docs/Specs/stream-control-overlay-utilities.md): Nunjucks' tags, loop
// variables, tests, filters and functions, and the app's own filters
// (apps/server/src/entities/overlays/browser/filters.js). A server test keeps
// the app filters and the Nunjucks names true to what the renderer has.
//
// Templates mark placeholders as [[name]]: the first is selected after an
// insert. [[selection]] is the selected text (or where the cursor goes).

export type UtilityGroup =
  | 'charts'
  | 'app-filters'
  | 'tags'
  | 'loop'
  | 'tests'
  | 'filters'
  | 'functions';

export const UTILITY_GROUPS: readonly { id: UtilityGroup; label: string }[] = [
  { id: 'charts', label: 'Charts' },
  { id: 'app-filters', label: 'App filters' },
  { id: 'tags', label: 'Tags' },
  { id: 'loop', label: 'Loop variables' },
  { id: 'tests', label: 'Tests' },
  { id: 'filters', label: 'Filters' },
  { id: 'functions', label: 'Functions' },
];

export interface OverlayUtility {
  group: UtilityGroup;
  /** `round`, `if`, `loop.index`. */
  name: string;
  /** `round(precision, method)`. */
  signature: string;
  /** The tooltip's first line. */
  description: string;
  /** The description without what a page listing several says once; charts only. */
  summary?: string;
  /** `3.4567 | round(2) → 3.46`. */
  example: string;
  /** Inserted inside `{{ }}` or `{% %}`; null: only outside (tags). */
  inTag: string | null;
  /** Inserted anywhere else. */
  outside: string;
  /** App filters only: the server's drift test runs it. */
  check?: { input: unknown; args?: unknown[]; output: string };
}

const unmark = (text: string) => text.replace(/\[\[|\]\]/g, '');

/** A filter: ` | name(args)` inside a tag, `{{ value | name(args) }}` elsewhere. `args` may mark a placeholder. */
function filter(
  group: 'app-filters' | 'filters',
  name: string,
  signature: string,
  description: string,
  example: string,
  args = '',
  check?: OverlayUtility['check'],
): OverlayUtility {
  const call = args ? `${name}(${args})` : name;
  return {
    group,
    name,
    signature,
    description,
    example,
    inTag: ` | ${call}`,
    outside: `{{ [[value]] | ${unmark(call)} }}`,
    ...(check ? { check } : {}),
  };
}

/** A test: ` is name` inside a tag, an `if` around the selection elsewhere. */
function test(
  name: string,
  signature: string,
  description: string,
  example: string,
  args = '',
): OverlayUtility {
  const call = args ? `${name}(${args})` : name;
  return {
    group: 'tests',
    name,
    signature,
    description,
    example,
    inTag: ` is ${call}`,
    outside: `{% if [[value]] is ${unmark(call)} %}[[selection]]{% endif %}`,
  };
}

function tag(
  name: string,
  signature: string,
  description: string,
  example: string,
  outside: string,
): OverlayUtility {
  return { group: 'tags', name, signature, description, example, inTag: null, outside };
}

function loopVar(name: string, description: string, example: string): OverlayUtility {
  return {
    group: 'loop',
    name,
    signature: name,
    description,
    example,
    inTag: name,
    outside: `{{ ${name} }}`,
  };
}

const APP_FILTERS: OverlayUtility[] = [
  filter(
    'app-filters',
    'laptime',
    'laptime',
    'A lap time in seconds as m:ss.mmm; — when missing.',
    '92.345 | laptime → 1:32.345',
    '',
    {
      input: 92.345,
      output: '1:32.345',
    },
  ),
  filter(
    'app-filters',
    'duration',
    'duration',
    'Seconds as h:mm:ss, hours only when there are some; — when missing.',
    '3725 | duration → 1:02:05',
    '',
    {
      input: 3725,
      output: '1:02:05',
    },
  ),
  filter(
    'app-filters',
    'hms',
    'hms',
    'Seconds as HH:mm:ss, hours always shown; — when missing.',
    '3725 | hms → 01:02:05',
    '',
    {
      input: 3725,
      output: '01:02:05',
    },
  ),
  filter(
    'app-filters',
    'gap',
    'gap(digits)',
    'A gap in seconds with a plus sign; — when missing.',
    '1.234 | gap → +1.2',
    '',
    {
      input: 1.234,
      output: '+1.2',
    },
  ),
  filter(
    'app-filters',
    'fixed',
    'fixed(digits)',
    'A number with a fixed number of decimals (2 by default); — when missing.',
    '3.4123 | fixed(2) → 3.41',
    '[[2]]',
    {
      input: 3.4123,
      args: [2],
      output: '3.41',
    },
  ),
  filter(
    'app-filters',
    'ordinal',
    'ordinal',
    'A position as 1st, 2nd, 3rd…; — when missing.',
    '22 | ordinal → 22nd',
    '',
    {
      input: 22,
      output: '22nd',
    },
  ),
  filter(
    'app-filters',
    'pos',
    'pos',
    'A position as P1, P2…; — when missing.',
    '1 | pos → P1',
    '',
    { input: 1, output: 'P1' },
  ),
  filter(
    'app-filters',
    'initials',
    'initials',
    'A name shortened to initials and the last name.',
    '"Jane Driver" | initials → J. Driver',
    '',
    {
      input: 'Jane Driver',
      output: 'J. Driver',
    },
  ),
];

const TAGS: OverlayUtility[] = [
  tag(
    'if',
    'if condition',
    'Shows its content only when the condition is true.',
    '{% if player.inPits %}In the pits{% endif %}',
    '{% if [[condition]] %}[[selection]]{% endif %}',
  ),
  tag(
    'elif',
    'elif condition',
    'Another condition inside an if, checked when the ones before were false.',
    '{% elif position == 2 %}',
    '{% elif [[condition]] %}',
  ),
  tag(
    'else',
    'else',
    'The content of an if (or for) when nothing before applied.',
    '{% else %}',
    '{% else %}',
  ),
  tag(
    'for',
    'for item in list',
    'Repeats its content for each item of a list.',
    '{% for d in standings %}{{ d.name }}{% endfor %}',
    '{% for [[item]] in list %}[[selection]]{% endfor %}',
  ),
  tag(
    'for … else',
    'for item in list … else',
    'A loop with what to show when the list is empty.',
    '{% for d in standings %}…{% else %}No cars{% endfor %}',
    '{% for [[item]] in list %}[[selection]]{% else %}Nothing yet{% endfor %}',
  ),
  tag(
    'set',
    'set name = value',
    'Stores a value under a name for later in the template.',
    '{% set best = laps.best %}',
    '{% set [[name]] = value %}',
  ),
  tag(
    'set (block)',
    'set name … endset',
    'Stores the rendered content under a name.',
    '{% set label %}P{{ position }}{% endset %}',
    '{% set [[name]] %}[[selection]]{% endset %}',
  ),
  tag(
    'macro',
    'macro name(args)',
    'A reusable piece of template, called like a function.',
    '{% macro row(d) %}{{ d.name }}{% endmacro %}',
    '{% macro [[name]](arg) %}[[selection]]{% endmacro %}',
  ),
  tag(
    'call',
    'call macro()',
    'Calls a macro, passing its content as caller().',
    '{% call card() %}Body{% endcall %}',
    '{% call [[macroName]]() %}[[selection]]{% endcall %}',
  ),
  tag(
    'include',
    'include "file"',
    "Renders another of the overlay's files here.",
    '{% include "partials/header.njk" %}',
    '{% include "[[partials/file.njk]]" %}',
  ),
  tag(
    'import',
    'import "file" as name',
    "Loads another file's macros under a name.",
    '{% import "macros.njk" as m %}',
    '{% import "[[macros.njk]]" as m %}',
  ),
  tag(
    'from … import',
    'from "file" import name',
    'Loads chosen macros from another file.',
    '{% from "macros.njk" import row %}',
    '{% from "[[macros.njk]]" import name %}',
  ),
  tag(
    'extends',
    'extends "file"',
    'Builds this file on a base template; fill its blocks.',
    '{% extends "base.njk" %}',
    '{% extends "[[base.njk]]" %}',
  ),
  tag(
    'block',
    'block name',
    'A named part a base template defines and a child can replace.',
    '{% block content %}…{% endblock %}',
    '{% block [[name]] %}[[selection]]{% endblock %}',
  ),
  tag(
    'filter',
    'filter name',
    'Applies a filter to all of its content.',
    '{% filter upper %}text{% endfilter %}',
    '{% filter [[upper]] %}[[selection]]{% endfilter %}',
  ),
  tag(
    'raw',
    'raw',
    'Shows its content as written, without running any tags.',
    '{% raw %}{{ not run }}{% endraw %}',
    '{% raw %}[[selection]]{% endraw %}',
  ),
  tag(
    'verbatim',
    'verbatim',
    'The same as raw.',
    '{% verbatim %}{{ not run }}{% endverbatim %}',
    '{% verbatim %}[[selection]]{% endverbatim %}',
  ),
  tag(
    'comment',
    '{# … #}',
    'A note in the template that is never shown.',
    '{# TODO: colours #}',
    '{# [[selection]] #}',
  ),
  tag(
    '{%- -%}',
    '{%- tag -%}',
    'Trims the whitespace before (-%) or after (%-) a tag.',
    '{%- if x -%}',
    '{%- [[if condition]] -%}',
  ),
];

const LOOP: OverlayUtility[] = [
  loopVar(
    'loop.index',
    'The current item number in a for loop, from 1.',
    '{{ loop.index }} → 1, 2, 3…',
  ),
  loopVar(
    'loop.index0',
    'The current item number in a for loop, from 0.',
    '{{ loop.index0 }} → 0, 1, 2…',
  ),
  loopVar(
    'loop.revindex',
    'Items left in the loop, counting this one (ends at 1).',
    '{{ loop.revindex }} → 3, 2, 1',
  ),
  loopVar(
    'loop.revindex0',
    'Items left in the loop after this one (ends at 0).',
    '{{ loop.revindex0 }} → 2, 1, 0',
  ),
  loopVar(
    'loop.first',
    'True for the first item of the loop.',
    '{% if loop.first %}Leader{% endif %}',
  ),
  loopVar(
    'loop.last',
    'True for the last item of the loop.',
    '{% if not loop.last %}, {% endif %}',
  ),
  loopVar('loop.length', 'How many items the loop has.', '{{ loop.length }} cars'),
];

const TESTS: OverlayUtility[] = [
  test('defined', 'defined', 'True when the value exists.', 'player.name is defined'),
  test('undefined', 'undefined', 'True when the value does not exist.', 'fuel.level is undefined'),
  test('null', 'null', 'True when the value is null (no data).', 'laps.best is null'),
  test(
    'number',
    'number',
    'True for a number: guards maths against missing data.',
    'gap is number',
  ),
  test('string', 'string', 'True for text.', 'name is string'),
  test('odd', 'odd', 'True for an odd number.', 'loop.index is odd'),
  test('even', 'even', 'True for an even number.', 'loop.index is even'),
  test(
    'divisibleby',
    'divisibleby(n)',
    'True when the number divides by n.',
    'lap is divisibleby(5)',
    '[[5]]',
  ),
  test(
    'eq',
    'eq(value)',
    'True when equal to the value (also equalto).',
    'position is eq(1)',
    '[[1]]',
  ),
  test(
    'equalto',
    'equalto(value)',
    'True when equal to the value.',
    'position is equalto(1)',
    '[[1]]',
  ),
  test('ne', 'ne(value)', 'True when not equal to the value.', 'position is ne(1)', '[[1]]'),
  test(
    'sameas',
    'sameas(value)',
    'True when it is the very same value (===).',
    'x is sameas(false)',
    '[[false]]',
  ),
  test(
    'lt',
    'lt(value)',
    'True when less than the value (also lessthan).',
    'gap is lt(1)',
    '[[1]]',
  ),
  test(
    'lessthan',
    'lessthan(value)',
    'True when less than the value.',
    'gap is lessthan(1)',
    '[[1]]',
  ),
  test('le', 'le(value)', 'True when less than or equal to the value.', 'gap is le(1)', '[[1]]'),
  test(
    'gt',
    'gt(value)',
    'True when greater than the value (also greaterthan).',
    'lap is gt(10)',
    '[[10]]',
  ),
  test(
    'greaterthan',
    'greaterthan(value)',
    'True when greater than the value.',
    'lap is greaterthan(10)',
    '[[10]]',
  ),
  test(
    'ge',
    'ge(value)',
    'True when greater than or equal to the value.',
    'lap is ge(10)',
    '[[10]]',
  ),
  test('lower', 'lower', 'True when the text is all lowercase.', 'name is lower'),
  test('upper', 'upper', 'True when the text is all uppercase.', 'name is upper'),
  test(
    'iterable',
    'iterable',
    'True for something a for loop can go through.',
    'standings is iterable',
  ),
  test('mapping', 'mapping', 'True for an object with named values.', 'player is mapping'),
  test('callable', 'callable', 'True for something that can be called.', 'row is callable'),
  test('escaped', 'escaped', 'True when the value is already marked safe.', 'html is escaped'),
  test('truthy', 'truthy', 'True when the value counts as true.', 'list is truthy'),
  test('falsy', 'falsy', 'True when the value counts as false (0, empty, null).', 'list is falsy'),
];

const f = (name: string, signature: string, description: string, example: string, args = '') =>
  filter('filters', name, signature, description, example, args);

const FILTERS: OverlayUtility[] = [
  f('abs', 'abs', 'The number without its sign.', '-3 | abs → 3'),
  f(
    'batch',
    'batch(size, fill)',
    'Splits a list into rows of a size.',
    '[1,2,3,4] | batch(2) → [[1,2],[3,4]]',
    '[[2]]',
  ),
  f(
    'capitalize',
    'capitalize',
    'First letter uppercase, the rest lowercase.',
    '"hELLO" | capitalize → Hello',
  ),
  f(
    'center',
    'center(width)',
    'Centres text in a width of spaces.',
    '"P1" | center(6) → "  P1  "',
    '[[20]]',
  ),
  f(
    'default',
    'default(value, boolean)',
    'A fallback when the value is missing (alias d).',
    'laps.best | default("—")',
    '"[[—]]"',
  ),
  f(
    'dictsort',
    'dictsort(caseSensitive, by)',
    'An object as a list of [key, value] pairs, sorted.',
    'times | dictsort',
  ),
  f(
    'dump',
    'dump(spaces)',
    'The value as JSON text: handy to see what data holds.',
    'player | dump(2)',
  ),
  f('escape', 'escape', 'Makes text safe to show as HTML (alias e).', '"<b>" | escape → &lt;b&gt;'),
  f('first', 'first', 'The first item of a list.', 'standings | first'),
  f('float', 'float(default)', 'Converts to a decimal number.', '"1.5" | float → 1.5'),
  f('forceescape', 'forceescape', 'Escapes HTML even when marked safe.', 'html | forceescape'),
  f(
    'groupby',
    'groupby(attribute)',
    'Groups a list by an attribute.',
    'standings | groupby("className")',
    '"[[className]]"',
  ),
  f(
    'indent',
    'indent(width, first)',
    'Indents each line by a number of spaces.',
    'text | indent(2)',
    '[[2]]',
  ),
  f('int', 'int(default)', 'Converts to a whole number.', '"3.7" | int → 3'),
  f(
    'join',
    'join(separator, attribute)',
    "Joins a list's items into text.",
    'names | join(", ")',
    '"[[, ]]"',
  ),
  f('last', 'last', 'The last item of a list.', 'standings | last'),
  f(
    'length',
    'length',
    'How many items a list (or characters a text) has.',
    'standings | length → 20',
  ),
  f(
    'list',
    'list',
    'Turns a value into a list (text into characters).',
    '"abc" | list → ["a","b","c"]',
  ),
  f('lower', 'lower', 'Lowercase text.', '"SPA" | lower → spa'),
  f('nl2br', 'nl2br', 'Turns line breaks into <br>.', 'notes | nl2br'),
  f('random', 'random', 'A random item of a list.', 'messages | random'),
  f(
    'reject',
    'reject(test, arg)',
    'Leaves out the items that pass a test.',
    'gaps | reject("null")',
    '"[[null]]"',
  ),
  f(
    'rejectattr',
    'rejectattr(attribute)',
    'Leaves out the items whose attribute is true.',
    'standings | rejectattr("inPits")',
    '"[[inPits]]"',
  ),
  f(
    'replace',
    'replace(old, new, max)',
    'Replaces text.',
    '"Spa 24" | replace("24", "") → Spa ',
    '"[[old]]", "new"',
  ),
  f('reverse', 'reverse', 'A list (or text) backwards.', 'standings | reverse'),
  f(
    'round',
    'round(precision, method)',
    'Rounds a number (method: common, floor, ceil).',
    '3.4567 | round(2) → 3.46',
    '[[2]]',
  ),
  f('safe', 'safe', 'Marks text as HTML to show as is.', 'html | safe'),
  f(
    'select',
    'select(test, arg)',
    'Keeps the items that pass a test.',
    'gaps | select("number")',
    '"[[number]]"',
  ),
  f(
    'selectattr',
    'selectattr(attribute)',
    'Keeps the items whose attribute is true.',
    'standings | selectattr("inPits")',
    '"[[inPits]]"',
  ),
  f(
    'slice',
    'slice(count, fill)',
    'Splits a list into a number of columns.',
    'standings | slice(2)',
    '[[2]]',
  ),
  f(
    'sort',
    'sort(reverse, caseSensitive, attribute)',
    'Sorts a list, optionally by an attribute.',
    'standings | sort(false, false, "position")',
    'false, false, "[[position]]"',
  ),
  f('string', 'string', 'Converts to text.', '12 | string → "12"'),
  f('striptags', 'striptags', 'Removes HTML tags from text.', '"<b>P1</b>" | striptags → P1'),
  f(
    'sum',
    'sum(attribute, start)',
    'Adds up a list, or one attribute of its items.',
    'laps | sum("time")',
  ),
  f('title', 'title', 'Each word capitalised.', '"lower third" | title → Lower Third'),
  f('trim', 'trim', 'Removes spaces at both ends.', '"  P1 " | trim → P1'),
  f(
    'truncate',
    'truncate(length, killwords, end)',
    'Shortens text to a length, ending with …',
    'name | truncate(10)',
    '[[10]]',
  ),
  f('upper', 'upper', 'Uppercase text.', '"spa" | upper → SPA'),
  f('urlencode', 'urlencode', 'Makes text safe in a URL.', '"a b" | urlencode → a%20b'),
  f('urlize', 'urlize(length, nofollow)', 'Turns URLs in text into links.', 'notes | urlize'),
  f('wordcount', 'wordcount', 'How many words a text has.', '"Le Mans 24" | wordcount → 3'),
];

const FUNCTIONS: OverlayUtility[] = [
  {
    group: 'functions',
    name: 'range',
    signature: 'range(start, stop, step)',
    description: 'A list of numbers from start up to (not including) stop.',
    example: 'range(0, 3) → [0, 1, 2]',
    inTag: 'range([[0]], 10)',
    outside: '{% for i in range([[0]], 10) %}[[selection]]{% endfor %}',
  },
  {
    group: 'functions',
    name: 'cycler',
    signature: 'cycler(a, b, …)',
    description: 'Takes turns through values: call next() for each one, e.g. row colours.',
    example: '{% set row = cycler("odd", "even") %}{{ row.next() }}',
    inTag: 'cycler("[[odd]]", "even")',
    outside: '{% set row = cycler("[[odd]]", "even") %}',
  },
  {
    group: 'functions',
    name: 'joiner',
    signature: 'joiner(separator)',
    description: 'Prints the separator every time but the first: between items in a loop.',
    example: '{% set sep = joiner(", ") %}{{ sep() }}',
    inTag: 'joiner("[[, ]]")',
    outside: '{% set sep = joiner("[[, ]]") %}',
  },
];

/** Drawn by the server as an image, read once per page load (Docs/Specs/overlay-charts.md). */
const RELOAD_NOTE =
  'Drawn once when the overlay loads: in OBS turn on "Refresh browser when scene becomes active".';

function chart(name: string, signature: string, description: string, call: string): OverlayUtility {
  return {
    group: 'charts',
    name,
    signature,
    description: `${description} ${RELOAD_NOTE}`,
    summary: description,
    example: `{{ ${unmark(call)} }}`,
    inTag: call,
    outside: `{{ ${call} }}`,
  };
}

const CHARTS: OverlayUtility[] = [
  chart(
    'compare_chart',
    'compare_chart(metric, who, width, height, title)',
    'Lap times of two to four cars side by side, with the gap to the first.',
    "compare_chart(metric='[[stint_avg]]', who=['player', 'classAhead'])",
  ),
  chart(
    'stint_chart',
    'stint_chart(metric, legend, width, height, title)',
    "Your car's pace in each stint, coloured by driver.",
    "stint_chart(metric='[[avg_by_stint]]')",
  ),
  chart(
    'line_chart',
    'line_chart(metric, who, last, legend, width, height, title)',
    'A series metric as a line graph, one line per car. Put the slug of your own series metric.',
    "line_chart(metric='[[my_metric]]', who=['player'], last=20)",
  ),
];

/** The chart functions' arguments, for the References page. */
export const CHART_ARGUMENTS: readonly { name: string; description: string }[] = [
  {
    name: 'metric',
    description:
      "Required. The slug of a built-in metric or one of the overlay owner's. compare_chart takes a lap time value (stint_avg, avg_lap, best_lap); stint_chart a lap time series by stint (avg_by_stint); line_chart any series, by lap or stint.",
  },
  {
    name: 'who',
    description:
      'A list of cars or drivers: two to four for compare_chart (required), one to four for line_chart (default player). Choose from: player, classAhead, classBehind, ahead, behind, leader, classLeader, camera, current, cameraDriver. The gap in compare_chart is to the first. ahead and behind are overall positions; classAhead and classBehind are in your class.',
  },
  {
    name: 'last',
    description:
      "Optional, line_chart only. How many of the newest laps or stints to show, 2 to 60; 20 by default. The metric's own limit applies first.",
  },
  {
    name: 'legend',
    description:
      "Optional, stint_chart and line_chart. Where the legend goes: 'above' (default), 'below', 'left' or 'right'.",
  },
  { name: 'width, height', description: 'Optional. Size in pixels, 100 to 1920.' },
  { name: 'title', description: 'Optional. The heading, up to 60 characters.' },
];

/** How every chart behaves, for the References page. */
export const CHART_NOTES: readonly string[] = [
  'The server draws a chart as an image when the overlay loads, and it stays that way until the overlay is loaded again. In OBS, turn on "Refresh browser when scene becomes active" to redraw it each time it appears.',
  "Lap time charts choose laps the same way for every car: no in, out or partial laps, and none over 1.07 times that car's median. A chart can differ slightly from the same metric shown as text.",
  'Fuel, speed and pedal data of other cars is private: their line usually reads "no data".',
  'When there is nothing to draw, the chart says why. It shows sample data only when the overlay is loaded with ?source=sample.',
];

export const OVERLAY_UTILITIES: readonly OverlayUtility[] = [
  ...CHARTS,
  ...APP_FILTERS,
  ...TAGS,
  ...LOOP,
  ...TESTS,
  ...FILTERS,
  ...FUNCTIONS,
];
