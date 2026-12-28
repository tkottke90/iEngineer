import {
  queryToDefinition,
  type CarPick,
  type ExploreAggregation,
  type ExploreAxis,
  type ExploreCatalogue,
  type ExploreCatalogueSource,
  type ExploreDimension,
  type ExploreFilter,
  type ExploreQuery,
  type ExploreShape,
  type ExploreSource,
  type RelativePick,
} from '@iracing-engineer/types';

// The Data Explorer's query as the page holds it (Docs/Specs/data-explorer-view.md §3). Every choice it offers comes
// from the server's catalogue; these helpers only move between them.

export type ExploreView = 'stat' | 'table' | 'bars' | 'lines';

/** A session as the session list gives it. */
export interface SessionSummary {
  sessionKey: string;
  trackName: string | null;
  sessionType?: string | null;
  startedAt: string;
}

export const DEFAULT_QUERY: ExploreQuery = {
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  sessions: [],
  filter: { validForPace: true },
  window: { kind: 'all' },
  groupBy: [],
};

const SOURCES: readonly ExploreSource[] = [
  'laps',
  'stints',
  'pit_stops',
  'car_samples',
  'telemetry_samples',
];
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function encodeQuery(query: ExploreQuery): string {
  return JSON.stringify(query);
}

/**
 * A query from `?q=`, or null when it is not one. Only the outline is checked here: the server validates every name and
 * answers a bad one with its own message.
 */
export function decodeQuery(raw: string | undefined): ExploreQuery | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const { source, field, aggregation } = parsed;
  if (
    !SOURCES.includes(source as ExploreSource) ||
    typeof field !== 'string' ||
    typeof aggregation !== 'string'
  ) {
    return null;
  }
  return {
    ...(parsed as unknown as ExploreQuery),
    sessions: Array.isArray(parsed.sessions)
      ? parsed.sessions.filter((s): s is string => typeof s === 'string')
      : [],
    filter: isRecord(parsed.filter) ? (parsed.filter as ExploreFilter) : {},
    window: isRecord(parsed.window) ? (parsed.window as ExploreQuery['window']) : { kind: 'all' },
    groupBy: Array.isArray(parsed.groupBy) ? (parsed.groupBy as ExploreDimension[]) : [],
  };
}

/** The view a URL names, when it is one. */
export function parseView(raw: string | undefined): ExploreView | null {
  return raw === 'stat' || raw === 'table' || raw === 'bars' || raw === 'lines' ? raw : null;
}

/** The query's groups as the server counts them: several sessions add the session. */
export function groupsOf(query: Pick<ExploreQuery, 'groupBy' | 'sessions'>): ExploreDimension[] {
  return query.sessions.length > 1 && !query.groupBy.includes('session')
    ? [...query.groupBy, 'session']
    : query.groupBy;
}

export function shapeOf(query: ExploreQuery): ExploreShape {
  if (query.axis) return 'series';
  return groupsOf(query).length > 0 ? 'rows' : 'value';
}

/** The views a shape can be shown as, the default first. */
export function viewsFor(shape: ExploreShape): ExploreView[] {
  if (shape === 'value') return ['stat'];
  if (shape === 'rows') return ['table', 'bars'];
  return ['lines'];
}

/** The view to show: the one chosen when the shape allows it, else the shape's default. */
export function viewOf(shape: ExploreShape, chosen: ExploreView | null): ExploreView {
  const views = viewsFor(shape);
  return chosen && views.includes(chosen) ? chosen : views[0];
}

export function sourceOf(
  catalogue: ExploreCatalogue,
  source: ExploreSource,
): ExploreCatalogueSource | undefined {
  return catalogue.sources.find((s) => s.name === source);
}

/**
 * The query with whatever the source, field, axis or groups no longer allow taken out: a field or aggregation the
 * source lacks falls back to its first, a filter, group or axis it does not offer is dropped, and the options that
 * need an axis, a group or a percentile go with them.
 */
export function prune(query: ExploreQuery, catalogue: ExploreCatalogue): ExploreQuery {
  const source = sourceOf(catalogue, query.source);
  if (!source) return query;
  const field = source.fields.find((f) => f.name === query.field) ?? source.fields[0];
  const aggregation = field.aggregations.includes(query.aggregation)
    ? query.aggregation
    : field.aggregations[0];
  const filter: ExploreFilter = {};
  for (const [k, v] of Object.entries(query.filter) as [keyof ExploreFilter, never][]) {
    if (source.filters.includes(k) && v !== undefined) filter[k] = v;
  }
  // A car by its index is a car of one session (Docs/Specs/live-session-charts.md §1).
  if (filter.cars && query.sessions.length > 1) {
    const relative = filter.cars.filter((p) => typeof p === 'string');
    if (relative.length > 0) filter.cars = relative;
    else delete filter.cars;
  }
  const window =
    query.window.kind === 'lastStint' && !source.stintWindow
      ? { kind: 'all' as const }
      : query.window;
  if (window.kind === 'lastStint') delete filter.stint;
  // The session's own group counts once several sessions are compared, so the other groups make room for it.
  const room =
    catalogue.limits.maxGroups -
    (query.sessions.length > 1 && !query.groupBy.includes('session') ? 1 : 0);
  const groupBy = query.groupBy
    .filter((d) => source.dimensions.includes(d))
    .slice(0, Math.max(0, room));
  const axis = query.axis && source.axes.includes(query.axis) ? query.axis : undefined;

  const next: ExploreQuery = {
    source: query.source,
    field: field.name,
    aggregation,
    sessions: query.sessions.slice(0, catalogue.limits.maxSessions),
    filter,
    window,
    groupBy,
  };
  if (aggregation === 'percentile') next.p = query.p ?? 0.9;
  if (axis) {
    next.axis = axis;
    if (query.rolling) next.rolling = query.rolling;
    else if (query.cumulative) next.cumulative = true;
  }
  if (query.topK && groupsOf(next).length > 0) {
    const max = axis ? catalogue.limits.maxLines : catalogue.limits.maxRows;
    next.topK = { k: Math.min(query.topK.k, max), order: query.topK.order };
  }
  if (query.markers?.length && markersApply(next)) next.markers = [...query.markers];
  // The car relative picks work around: kept while there is a relative pick in one session.
  if (
    query.relativeTo !== undefined &&
    next.sessions.length <= 1 &&
    next.filter.cars?.some((p) => typeof p === 'string')
  ) {
    next.relativeTo = query.relativeTo;
  }
  if (
    query.reference &&
    axis &&
    field.aggregations.includes(query.reference.aggregation) &&
    referenceFits(query.reference.aggregation)
  ) {
    next.reference =
      query.reference.aggregation === 'percentile'
        ? { aggregation: 'percentile', p: query.reference.p ?? 0.9 }
        : { aggregation: query.reference.aggregation };
  }
  return next;
}

/** A count or a sum is not on the field's scale: as a line's level it would flatten the lines it sits by. */
export const referenceFits = (aggregation: ExploreAggregation) =>
  !['count', 'sum', 'first', 'last'].includes(aggregation);

/** Markers go on a car's lines along the lap or the lap distance (Docs/Specs/live-session-charts.md §1). */
export function markersApply(query: ExploreQuery): boolean {
  if (query.axis !== 'lap' && query.axis !== 'lapDistance') return false;
  return query.groupBy.includes('car') || (query.filter.cars?.length ?? 0) > 0;
}

/** A line's points are single laps of one car, so the server says which were in, out or invalid laps. */
export function flagsApply(query: ExploreQuery): boolean {
  if (query.source !== 'laps' || (query.axis !== 'lap' && query.axis !== 'lapInStint'))
    return false;
  if (query.rolling || query.cumulative) return false;
  return (
    query.groupBy.some((d) => d === 'car' || d === 'driver' || d === 'stint') ||
    query.filter.cars?.length === 1
  );
}

/**
 * Whether each point is one lap's own value, so there is nothing to aggregate: laps along the lap with a line per car
 * or driver (or one picked car), or along the lap in the stint when the lines are also per stint. A rolling window or
 * running total mixes laps, and a count or standard deviation is about the point rather than the lap.
 */
export function pointsAreLaps(query: ExploreQuery): boolean {
  if (query.source !== 'laps' || query.rolling || query.cumulative) return false;
  if (query.aggregation === 'count' || query.aggregation === 'stddev') return false;
  const oneCar =
    query.groupBy.some((d) => d === 'car' || d === 'driver') || query.filter.cars?.length === 1;
  if (query.axis === 'lap') return oneCar;
  return query.axis === 'lapInStint' && oneCar && query.groupBy.includes('stint');
}

/** How flagged laps are drawn: left out (a gap in the line), or as hollow points. */
export type FlagsMode = 'hide' | 'hollow';

/** What a line does where it has no data: stops, runs on to the next value, or drops to zero. */
export type GapsMode = 'break' | 'connect' | 'zero';

export const GAPS_MODES: readonly GapsMode[] = ['break', 'connect', 'zero'];

/** `?gaps=` from the URL, else break. */
export const parseGaps = (raw: string | undefined): GapsMode =>
  GAPS_MODES.find((m) => m === raw) ?? 'break';

/** Line thicknesses in the chart's own units, which scale with its width. */
export const LINE_WIDTHS = [1, 2, 3, 4] as const;
export type LineWidth = (typeof LINE_WIDTHS)[number];

/** `?width=` from the URL, else 2. */
export const parseLineWidth = (raw: string | undefined): LineWidth =>
  LINE_WIDTHS.find((w) => String(w) === raw) ?? 2;

/** A y axis set by hand: its bottom and top. Auto is no range. */
export type YRange = [number, number];

/** `?y=min,max` from the URL, else auto. */
export function parseYRange(raw: string | undefined): YRange | null {
  const parts = raw?.split(',').map((p) => (p.trim() === '' ? NaN : Number(p))) ?? [];
  const [min, max] = parts;
  return parts.length === 2 && Number.isFinite(min) && Number.isFinite(max) && min < max
    ? [min, max]
    : null;
}

/** What a y range was set for: queries with another key have values on another scale, so they start at auto. */
export const yScaleKey = (q: ExploreQuery) =>
  [q.source, q.field, q.aggregation, q.cumulative ?? false].join('|');

/** `?flags=` from the URL: hollow, else hide. */
export const parseFlags = (raw: string | undefined): FlagsMode =>
  raw === 'hollow' ? 'hollow' : 'hide';

export interface Example {
  name: string;
  query: Omit<ExploreQuery, 'sessions'>;
}

const base = { filter: {}, window: { kind: 'all' as const }, groupBy: [] as ExploreDimension[] };
// Pace reads valid laps only; the chip says so rather than leaving it to the server's default.
const pace = { ...base, filter: { validForPace: true } };

/** The comparisons the notes start from (Docs/Notes/data-explorer.notes.md). */
const COMPARISONS: readonly Example[] = [
  {
    name: 'Total fuel',
    query: { ...base, source: 'laps', field: 'fuel_used', aggregation: 'sum' },
  },
  {
    name: 'Fuel over time',
    query: {
      ...base,
      source: 'laps',
      field: 'fuel_used',
      aggregation: 'sum',
      axis: 'lap',
      cumulative: true,
    },
  },
  {
    name: 'Average pace',
    query: { ...pace, source: 'laps', field: 'lap_time', aggregation: 'avg' },
  },
  {
    name: 'Pace over time',
    query: {
      ...pace,
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      axis: 'lap',
      rolling: 3,
    },
  },
  {
    name: 'Pace by driver',
    query: { ...pace, source: 'laps', field: 'lap_time', aggregation: 'avg', groupBy: ['driver'] },
  },
  {
    name: 'Best lap by team (top 10)',
    query: {
      ...pace,
      source: 'laps',
      field: 'lap_time',
      aggregation: 'min',
      groupBy: ['car'],
      topK: { k: 10, order: 'asc' },
    },
  },
];

/** The hub session explorer's charts, as queries (Docs/Specs/live-session-charts.md §4). */
const LIVE_RACE: readonly Example[] = [
  {
    name: 'Gap to the car ahead',
    query: {
      ...base,
      source: 'car_samples',
      field: 'gap_ahead',
      aggregation: 'avg',
      filter: { cars: ['player'] },
      axis: 'lapDistance',
      markers: ['pits'],
    },
  },
  {
    name: 'Position battle',
    query: {
      ...base,
      source: 'car_samples',
      field: 'position',
      aggregation: 'avg',
      filter: { cars: ['player', 'ahead', 'behind'] },
      groupBy: ['car'],
      axis: 'lapDistance',
      markers: ['pits', 'drivers'],
    },
  },
  {
    name: 'Stints compared',
    query: {
      ...pace,
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      filter: { ...pace.filter, cars: ['player'] },
      groupBy: ['stint'],
      axis: 'lapInStint',
      reference: { aggregation: 'avg' },
    },
  },
  {
    name: "Who's fading",
    query: {
      ...pace,
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      filter: { ...pace.filter, cars: ['player', 'ahead', 'behind', 'leader'] },
      groupBy: ['car'],
      axis: 'lap',
      rolling: 3,
    },
  },
  {
    name: 'Driver pace',
    query: {
      ...pace,
      source: 'laps',
      field: 'lap_time',
      aggregation: 'avg',
      filter: { ...pace.filter, cars: ['player'] },
      groupBy: ['driver'],
      axis: 'lap',
      reference: { aggregation: 'avg' },
      markers: ['drivers'],
    },
  },
];

/** The Examples menu, in its groups. */
export const EXAMPLE_GROUPS: readonly { label: string; examples: readonly Example[] }[] = [
  { label: 'Comparisons', examples: COMPARISONS },
  { label: 'Live race', examples: LIVE_RACE },
];

export const EXAMPLES: readonly Example[] = EXAMPLE_GROUPS.flatMap((g) => g.examples);

/** An example over the sessions already chosen, fitted to the limits. */
export function exampleQuery(
  example: Example,
  sessions: readonly string[],
  catalogue: ExploreCatalogue | null,
): ExploreQuery {
  const query: ExploreQuery = { ...example.query, sessions: [...sessions] };
  return catalogue ? prune(query, catalogue) : query;
}

const AXIS_NAMES: Record<ExploreAxis, string> = {
  lap: 'lap',
  stint: 'stint',
  lapInStint: 'lap in stint',
  lapDistance: 'lap distance',
  driverStint: 'driver stint',
};

/** An axis as the page names it: `lapInStint` as "lap in stint". */
export const axisName = (axis: ExploreAxis) => AXIS_NAMES[axis];

/** Why a query can't be saved as a metric, or null when it can (Docs/Specs/live-session-charts.md §5). */
export function saveRefusal(query: ExploreQuery): string | null {
  const t = queryToDefinition(query);
  if (t.ok) return null;
  return t.reason === 'axis'
    ? "This axis can't be used in a metric yet"
    : "Grouped queries can't be saved yet";
}

/** `lap_time` as "lap time". */
export const humanize = (name: string) => name.replace(/_/g, ' ');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Spa · 17 Dec · Race", as the server labels a session group. */
export function sessionName(session: SessionSummary): string {
  const d = new Date(session.startedAt);
  const date = Number.isNaN(d.getTime())
    ? session.sessionKey
    : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const type = session.sessionType?.toLowerCase() === 'unknown' ? null : session.sessionType;
  return [session.trackName, date, type].filter(Boolean).join(' · ');
}

const FILTER_NAMES: Record<keyof ExploreFilter, string> = {
  carClass: 'class',
  cars: 'cars',
  driverId: 'driver',
  stint: 'stint',
  validForPace: 'valid for pace',
  validForFuel: 'valid for fuel',
};

export const filterName = (key: keyof ExploreFilter) => FILTER_NAMES[key];

/** A relative pick as a line or a picker names it. */
export const PICK_LABELS: Record<RelativePick, string> = {
  player: 'Your car',
  ahead: 'Car ahead',
  behind: 'Car behind',
  leader: 'Leader',
  classLeader: 'Class leader',
};

const PICK_NAMES: Record<RelativePick, string> = {
  player: 'you',
  ahead: 'ahead',
  behind: 'behind',
  leader: 'leader',
  classLeader: 'class leader',
};

/** A car pick as a chip reads it: `you`, `ahead`, or a car by its number when known (`#23`), else its index. */
export function pickName(pick: CarPick, carNumber?: (carIdx: number) => string | null): string {
  if (typeof pick === 'string') return PICK_NAMES[pick];
  const n = carNumber?.(pick);
  return n ? `#${n}` : `car ${pick}`;
}

/** One chip per filter and window that applies: `valid for pace`, `not valid for fuel`, `car 3`, `last 5`. */
export function filterChips(
  query: ExploreQuery,
  carNumber?: (carIdx: number) => string | null,
): { key: string; label: string }[] {
  const chips: { key: string; label: string }[] = [];
  for (const [key, value] of Object.entries(query.filter) as [keyof ExploreFilter, unknown][]) {
    if (value === null || value === undefined) continue;
    const name = FILTER_NAMES[key];
    const label =
      typeof value === 'boolean'
        ? value
          ? name
          : `not ${name}`
        : Array.isArray(value)
          ? `${name}: ${(value as CarPick[]).map((p) => pickName(p, carNumber)).join(', ')}`
          : `${name} ${String(value)}`;
    chips.push({ key, label });
  }
  if (query.window.kind === 'lastN') chips.push({ key: 'window', label: `last ${query.window.n}` });
  if (query.window.kind === 'lastStint') chips.push({ key: 'window', label: 'last stint' });
  return chips;
}

/** The Layers chip: `pits · avg line`, or `none`. */
export function layersLabel(query: ExploreQuery): string {
  const parts: string[] = [...(query.markers ?? [])];
  if (query.reference) parts.push(`${query.reference.aggregation} line`);
  return parts.length > 0 ? parts.join(' · ') : 'none';
}

export function aggregateLabel(query: ExploreQuery): string {
  const aggregation =
    query.aggregation === 'percentile' ? `p${Math.round((query.p ?? 0) * 100)}` : query.aggregation;
  const parts = [pointsAreLaps(query) ? 'each lap' : aggregation];
  if (query.rolling) parts.push(`rolling ${query.rolling}`);
  if (query.cumulative) parts.push('running total');
  if (query.topK)
    parts.push(`${query.topK.order === 'asc' ? 'lowest' : 'highest'} ${query.topK.k}`);
  return parts.join(' · ');
}

/**
 * Each session's name; two sessions of one type at one track on one day read the same, so those also get their sub-session id, as
 * the server labels them in a result.
 */
export function sessionNames(sessions: readonly SessionSummary[]): Map<string, string> {
  const names = new Map(sessions.map((s) => [s.sessionKey, sessionName(s)]));
  const counts = new Map<string, number>();
  for (const name of names.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const [key, name] of names)
    if ((counts.get(name) ?? 0) > 1) names.set(key, `${name} · ${key.split(':')[0]}`);
  return names;
}

export function sessionsLabel(
  query: ExploreQuery,
  sessions: readonly SessionSummary[] | null,
): string {
  if (query.sessions.length === 0) return 'newest session';
  if (query.sessions.length > 1) return `${query.sessions.length} sessions`;
  return sessionNames(sessions ?? []).get(query.sessions[0]) ?? query.sessions[0];
}

/** The unit a field's values are in, for the stat view. */

const AGGREGATION_WORDS: Record<Exclude<ExploreAggregation, 'percentile'>, string> = {
  avg: 'Average',
  min: 'Lowest',
  max: 'Highest',
  sum: 'Total',
  count: 'Count of',
  stddev: 'Standard deviation of',
  first: 'First',
  last: 'Last',
};

/** 90 as "90th". */
const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix = tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
};

function aggregationWords({ aggregation, field, p }: ExploreQuery): string {
  if (aggregation === 'percentile') return `${ordinal(Math.round((p ?? 0) * 100))} percentile`;
  // A low lap time is the good one.
  if (field === 'lap_time' && aggregation === 'min') return 'Best';
  if (field === 'lap_time' && aggregation === 'max') return 'Slowest';
  return AGGREGATION_WORDS[aggregation];
}

function filterWords(query: ExploreQuery, carNumber?: (carIdx: number) => string | null): string[] {
  const { cars, carClass, driverId, stint, validForPace, validForFuel } = query.filter;
  const words: string[] = [];
  if (cars?.length) {
    words.push(
      cars
        .map((pick) => {
          if (typeof pick === 'string') return PICK_LABELS[pick];
          const n = carNumber?.(pick);
          return n ? `Car #${n}` : 'One car';
        })
        .join(', '),
    );
  }
  // The query holds ids for a class and a driver, which mean nothing to a reader.
  if (carClass != null) words.push('One class');
  if (driverId != null) words.push('One driver');
  if (stint != null) words.push(stint === 'last' ? 'Latest stint' : `Stint ${stint}`);
  // The server keeps a lap time to valid-for-pace laps unless the query says otherwise.
  const pace =
    validForPace === undefined && query.source === 'laps' && query.field === 'lap_time'
      ? true
      : validForPace;
  if (pace != null) words.push(pace ? 'Valid-for-pace laps' : 'Laps not valid for pace');
  if (validForFuel != null)
    words.push(validForFuel ? 'Valid-for-fuel laps' : 'Laps not valid for fuel');
  return words;
}

/**
 * A result's heading in words, from the query that ran: what is measured, then over what. The same query always reads
 * the same.
 */
export function chartTitle(
  query: ExploreQuery,
  sessionKeys: readonly string[],
  sessions: readonly SessionSummary[],
  carNumber?: (carIdx: number) => string | null,
): { title: string; subtitle: string } {
  const field = humanize(query.field);
  let title = pointsAreLaps(query)
    ? field.charAt(0).toUpperCase() + field.slice(1)
    : `${aggregationWords(query)} ${field}`;
  if (query.axis)
    title += ` ${query.axis === 'lapDistance' ? 'along' : 'per'} ${axisName(query.axis)}`;
  const groups: string[] = [...query.groupBy];
  if (sessionKeys.length > 1 && !groups.includes('session')) groups.push('session');
  if (groups.length) title += `, by ${groups.join(' and ')}`;

  const names = sessionNames(sessions);
  const parts = [sessionKeys.map((k) => names.get(k) ?? k).join(' vs ')];
  parts.push(...filterWords(query, carNumber));
  if (query.window.kind === 'lastN') parts.push(`Last ${query.window.n}`);
  if (query.window.kind === 'lastStint') parts.push('Latest stint');
  if (query.rolling) parts.push(`Rolling over ${query.rolling}`);
  if (query.cumulative) parts.push('Running total');
  if (query.topK)
    parts.push(`${query.topK.order === 'asc' ? 'Lowest' : 'Highest'} ${query.topK.k} only`);
  return { title, subtitle: parts.filter(Boolean).join(' · ') };
}
