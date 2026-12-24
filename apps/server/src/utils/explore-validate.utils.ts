import { MARKER_KINDS, MAX_PICKS, RELATIVE_PICKS } from '@iracing-engineer/types';
import type {
  CarPick,
  ExploreAggregation,
  ExploreAxis,
  ExploreDimension,
  ExploreFilter,
  ExploreLimits,
  ExploreMarkerKind,
  ExploreQuery,
  ExploreSource,
} from '@iracing-engineer/types';
import { MAX_ID_LENGTH, MAX_ROLLING, SOURCES, SOURCE_NAMES } from './metrics-whitelist.utils.js';
import { isRecord, validateFilter, validateWindow } from './metrics-validate.utils.js';
import { DIMENSIONS, EXPLORE_SOURCES, aggregationsFor } from './explore-whitelist.utils.js';

const AXES: readonly ExploreAxis[] = ['lap', 'stint', 'lapInStint', 'lapDistance', 'driverStint'];

export type ExploreValidation =
  | { ok: true; query: ExploreQuery }
  | { ok: false; errors: Record<string, string> };

const KEYS = [
  'source',
  'field',
  'aggregation',
  'p',
  'sessions',
  'filter',
  'window',
  'groupBy',
  'axis',
  'rolling',
  'cumulative',
  'topK',
  'markers',
  'reference',
  'relativeTo',
];

/**
 * Checks an explorer query from the browser against the whitelist and the limits (Docs/Specs/data-explorer-view.md
 * §1-2), and returns a normalised copy or every problem keyed by path. As for metrics, nothing from the input is ever an
 * identifier: names are matched against the whitelist, everything else becomes a bound parameter.
 */
export function validateExploreQuery(input: unknown, limits: ExploreLimits): ExploreValidation {
  const errors: Record<string, string> = {};
  if (!isRecord(input)) return { ok: false, errors: { query: 'must be an object' } };
  for (const k of Object.keys(input)) if (!KEYS.includes(k)) errors[k] = 'unknown property';

  const source = input.source;
  const spec =
    typeof source === 'string' && (SOURCE_NAMES as string[]).includes(source)
      ? SOURCES[source as ExploreSource]
      : null;
  if (!spec) errors.source = `must be one of ${SOURCE_NAMES.join(', ')}`;
  const explore = spec ? EXPLORE_SOURCES[source as ExploreSource] : null;

  const field = input.field;
  const fieldOk = spec !== null && typeof field === 'string' && Object.hasOwn(spec.fields, field);
  if (spec && !fieldOk) errors.field = `must be one of ${Object.keys(spec.fields).join(', ')}`;

  const aggregation = input.aggregation;
  const offered = fieldOk ? aggregationsFor(source as ExploreSource, field as string) : null;
  if (typeof aggregation !== 'string') errors.aggregation = 'must be an aggregation';
  else if (offered && !offered.includes(aggregation as ExploreAggregation)) {
    errors.aggregation = `${aggregation} does not apply to ${String(field)}; use one of ${offered.join(', ')}`;
  }

  let p: number | undefined;
  if (aggregation === 'percentile') {
    if (typeof input.p !== 'number' || !Number.isFinite(input.p) || input.p < 0 || input.p > 1) {
      errors.p = 'percentile needs p between 0 and 1';
    } else p = input.p;
  } else if (input.p !== undefined && input.p !== null) {
    errors.p = 'only valid with the percentile aggregation';
  }

  const sessions = validateSessions(input.sessions, limits, errors);
  // `cars` is the explorer's own filter; the rest is the metrics' (Docs/Specs/live-session-charts.md §1).
  const rawFilter = input.filter ?? {};
  const { cars: rawCars, ...metricFilter } = isRecord(rawFilter) ? rawFilter : { cars: undefined };
  if ('carIdx' in metricFilter) {
    errors['filter.carIdx'] = 'unknown property; pick cars with cars';
    delete metricFilter.carIdx;
  }
  const filter: ExploreFilter = validateFilter(
    isRecord(rawFilter) ? metricFilter : rawFilter,
    spec,
    errors,
  );
  const cars = validateCars(rawCars, spec, sessions.length, errors);
  if (cars) filter.cars = cars;
  const window = validateWindow(input.window ?? { kind: 'all' }, spec, errors);
  if (window.kind === 'lastStint' && filter.stint != null) {
    errors['filter.stint'] = 'cannot be combined with the lastStint window';
  }

  const groupBy = validateGroupBy(input.groupBy, explore, sessions.length, limits, errors);

  let axis: ExploreAxis | undefined;
  if (input.axis !== undefined && input.axis !== null) {
    if (!AXES.includes(input.axis as ExploreAxis))
      errors.axis = `must be one of ${AXES.join(', ')}`;
    else if (explore && !explore.axes.includes(input.axis as ExploreAxis)) {
      errors.axis = `${input.axis} is not an axis of ${String(source)}`;
    } else axis = input.axis as ExploreAxis;
  }

  let rolling: number | undefined;
  if (input.rolling !== undefined && input.rolling !== null) {
    if (!axis) errors.rolling = 'only valid with an axis';
    else if (
      !Number.isInteger(input.rolling) ||
      (input.rolling as number) < 2 ||
      (input.rolling as number) > MAX_ROLLING
    ) {
      errors.rolling = `must be a whole number from 2 to ${MAX_ROLLING}`;
    } else rolling = input.rolling as number;
  }

  let cumulative: boolean | undefined;
  if (input.cumulative !== undefined && input.cumulative !== null) {
    if (typeof input.cumulative !== 'boolean') errors.cumulative = 'must be true or false';
    else if (input.cumulative && !axis) errors.cumulative = 'only valid with an axis';
    else if (input.cumulative) cumulative = true;
  }
  if (rolling !== undefined && cumulative) errors.cumulative = 'cannot be combined with rolling';

  const grouped = groupBy.length > 0 || sessions.length > 1;
  let topK: ExploreQuery['topK'];
  if (input.topK !== undefined && input.topK !== null) {
    const max = axis ? limits.maxLines : limits.maxRows;
    if (!grouped) errors.topK = 'only valid with a group';
    else if (!isRecord(input.topK)) errors.topK = 'must be an object';
    else if (
      !Number.isInteger(input.topK.k) ||
      (input.topK.k as number) < 1 ||
      (input.topK.k as number) > max
    ) {
      errors['topK.k'] = `must be a whole number from 1 to ${max}`;
    } else if (
      input.topK.order !== undefined &&
      input.topK.order !== 'asc' &&
      input.topK.order !== 'desc'
    ) {
      errors['topK.order'] = 'must be asc or desc';
    } else topK = { k: input.topK.k as number, order: input.topK.order === 'asc' ? 'asc' : 'desc' };
  }

  const relativeTo = validateRelativeTo(input.relativeTo, sessions.length, filter, errors);
  const markers = validateMarkers(input.markers, axis, groupBy, filter, errors);
  const reference = validateReference(input.reference, axis, offered, errors);

  if (Object.keys(errors).length > 0 || !spec || !fieldOk) return { ok: false, errors };

  // Pace skips in and out laps unless the author says otherwise (explicit null), as metrics do.
  if (source === 'laps' && field === 'lap_time' && filter.validForPace === undefined)
    filter.validForPace = true;
  const query: ExploreQuery = {
    source: source as ExploreSource,
    field: field as string,
    aggregation: aggregation as ExploreAggregation,
    sessions,
    filter,
    window,
    groupBy,
  };
  if (p !== undefined) query.p = p;
  if (axis) query.axis = axis;
  if (rolling !== undefined) query.rolling = rolling;
  if (cumulative) query.cumulative = true;
  if (topK) query.topK = topK;
  if (markers) query.markers = markers;
  if (reference) query.reference = reference;
  if (relativeTo !== null) query.relativeTo = relativeTo;
  return { ok: true, query };
}

function validateSessions(
  raw: unknown,
  limits: ExploreLimits,
  errors: Record<string, string>,
): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.sessions = 'must be a list of session keys';
    return [];
  }
  if (raw.length > limits.maxSessions) {
    errors.sessions = `at most ${limits.maxSessions} sessions: narrow the scope`;
    return [];
  }
  const out: string[] = [];
  raw.forEach((key, i) => {
    if (typeof key !== 'string' || key.length === 0 || key.length > MAX_ID_LENGTH) {
      errors[`sessions.${i}`] = 'must be a session key';
    } else if (out.includes(key)) errors[`sessions.${i}`] = 'listed twice';
    else out.push(key);
  });
  return out;
}

/** Group-bys: offered by the source, distinct, and at most the limit counting the session group several sessions add. */
function validateGroupBy(
  raw: unknown,
  explore: (typeof EXPLORE_SOURCES)[ExploreSource] | null,
  sessionCount: number,
  limits: ExploreLimits,
  errors: Record<string, string>,
): ExploreDimension[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.groupBy = 'must be a list of dimensions';
    return [];
  }
  const out: ExploreDimension[] = [];
  raw.forEach((d, i) => {
    if (!DIMENSIONS.includes(d as ExploreDimension))
      errors[`groupBy.${i}`] = `must be one of ${DIMENSIONS.join(', ')}`;
    else if (explore && !explore.dimensions.includes(d as ExploreDimension)) {
      errors[`groupBy.${i}`] = `cannot group by ${String(d)} here`;
    } else if (out.includes(d as ExploreDimension)) errors[`groupBy.${i}`] = 'listed twice';
    else out.push(d as ExploreDimension);
  });
  const total = out.length + (sessionCount > 1 && !out.includes('session') ? 1 : 0);
  if (total > limits.maxGroups) {
    errors.groupBy =
      sessionCount > 1
        ? `at most ${limits.maxGroups} groups, the session included when comparing sessions`
        : `at most ${limits.maxGroups} groups`;
  }
  return out;
}

/** Up to MAX_PICKS distinct cars: an index, or a relative pick. Specific cars need a single session (or the newest). */
function validateCars(
  raw: unknown,
  spec: (typeof SOURCES)[ExploreSource] | null,
  sessionCount: number,
  errors: Record<string, string>,
): CarPick[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) {
    errors['filter.cars'] = 'must be an array of cars';
    return null;
  }
  if (spec && !spec.hasCar) {
    errors['filter.cars'] = `not available on ${spec.table}`;
    return null;
  }
  if (raw.length > MAX_PICKS) {
    errors['filter.cars'] = `at most ${MAX_PICKS} cars`;
    return null;
  }
  const picks: CarPick[] = [];
  raw.forEach((v: unknown, i) => {
    const ok =
      (typeof v === 'string' && (RELATIVE_PICKS as readonly string[]).includes(v)) ||
      (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1000);
    if (!ok)
      errors[`filter.cars.${i}`] = `must be a car index or one of ${RELATIVE_PICKS.join(', ')}`;
    else if (picks.includes(v as CarPick)) errors[`filter.cars.${i}`] = 'duplicate';
    else picks.push(v as CarPick);
  });
  if (sessionCount > 1 && picks.some((p) => typeof p === 'number')) {
    errors['filter.cars'] =
      'specific cars need a single session; relative picks work across sessions';
  }
  return picks.length > 0 ? picks : null;
}

/**
 * Pit stops, stint starts and new drivers marked on a series of cars along the lap or the lap distance (Docs/Specs/
 * live-session-charts.md §1). A line must be a car's: grouped by car, or the query picks its cars.
 */
function validateMarkers(
  raw: unknown,
  axis: ExploreAxis | undefined,
  groupBy: readonly ExploreDimension[],
  filter: ExploreFilter,
  errors: Record<string, string>,
): ExploreMarkerKind[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.some((k) => !(MARKER_KINDS as readonly unknown[]).includes(k))) {
    errors.markers = `must be a list of ${MARKER_KINDS.join(', ')}`;
    return null;
  }
  const kinds = MARKER_KINDS.filter((k) => raw.includes(k));
  if (kinds.length === 0) return null;
  if (axis !== 'lap' && axis !== 'lapDistance')
    errors.markers = 'only on the lap or lap distance axis';
  else if (!groupBy.includes('car') && !(filter.cars && filter.cars.length > 0)) {
    errors.markers = "need a car's lines: group by car or pick the cars";
  }
  return kinds;
}

/** A series' reference level: an aggregation the field offers, with p for a percentile. */
function validateReference(
  raw: unknown,
  axis: ExploreAxis | undefined,
  offered: readonly ExploreAggregation[] | null,
  errors: Record<string, string>,
): ExploreQuery['reference'] | null {
  if (raw === undefined || raw === null) return null;
  if (!axis) {
    errors.reference = 'only valid on a series (with an axis)';
    return null;
  }
  if (!isRecord(raw) || typeof raw.aggregation !== 'string') {
    errors.reference = 'must be an object with an aggregation';
    return null;
  }
  const aggregation = raw.aggregation as ExploreAggregation;
  if (offered && !offered.includes(aggregation)) {
    errors['reference.aggregation'] = `use one of ${offered.join(', ')}`;
    return null;
  }
  if (aggregation === 'percentile') {
    if (typeof raw.p !== 'number' || !Number.isFinite(raw.p) || raw.p < 0 || raw.p > 1) {
      errors['reference.p'] = 'percentile needs p between 0 and 1';
      return null;
    }
    return { aggregation, p: raw.p };
  }
  return { aggregation };
}

/** The car relative picks are worked out around: a car of one session, and only with a relative pick to move. */
function validateRelativeTo(
  raw: unknown,
  sessionCount: number,
  filter: ExploreFilter,
  errors: Record<string, string>,
): number | null {
  if (raw === undefined || raw === null) return null;
  if (!Number.isInteger(raw) || (raw as number) < 0 || (raw as number) >= 1000) {
    errors.relativeTo = 'must be a car index from 0 to 999';
  } else if (sessionCount > 1) {
    errors.relativeTo = 'needs a single session';
  } else if (!(filter.cars ?? []).some((p) => typeof p === 'string')) {
    errors.relativeTo =
      'only with a relative car pick (player, ahead, behind, leader, classLeader)';
  } else return raw as number;
  return null;
}
