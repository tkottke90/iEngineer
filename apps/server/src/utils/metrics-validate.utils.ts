// Ported from apps/hub-server/src/metrics/validate.ts (Docs/Specs/server-metrics.md).
import { BUILTIN_SLUGS, METRIC_SLUG_PATTERN, metricSlugFromName } from '@iracing-engineer/types';
import {
  AGGREGATIONS,
  MAX_ID_LENGTH,
  MAX_LAST_N,
  MAX_ROLLING,
  MAX_SERIES_LIMIT,
  SOURCES,
  SOURCE_NAMES,
} from './metrics-whitelist.utils.js';
import type {
  MetricAggregation,
  MetricDefinition,
  MetricFilter,
  MetricGroupBy,
  MetricSource,
  MetricWindow,
} from '../types/metrics.js';

export type ValidationResult =
  | { ok: true; def: MetricDefinition }
  | { ok: false; errors: Record<string, string> };

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const FILTER_KEYS = [
  'carClass',
  'carIdx',
  'driverId',
  'stint',
  'validForPace',
  'validForFuel',
] as const;

/**
 * Checks a definition from the browser or the API against the whitelist and
 * returns a normalised copy, or every problem found keyed by path. Nothing from
 * the input is ever used as an identifier: names are matched against the
 * whitelist, and everything else becomes a bound parameter later.
 */
export function validateDefinition(input: unknown): ValidationResult {
  const errors: Record<string, string> = {};
  if (!isRecord(input)) return { ok: false, errors: { definition: 'must be an object' } };

  for (const k of Object.keys(input)) {
    if (
      ![
        'source',
        'field',
        'aggregation',
        'p',
        'filter',
        'window',
        'shape',
        'groupBy',
        'rolling',
        'cumulative',
        'limit',
      ].includes(k)
    ) {
      errors[k] = 'unknown property';
    }
  }

  const source = input.source;
  const spec =
    typeof source === 'string' && (SOURCE_NAMES as string[]).includes(source)
      ? SOURCES[source as MetricSource]
      : null;
  if (!spec) errors.source = `must be one of ${SOURCE_NAMES.join(', ')}`;

  const field = input.field;
  const fieldSpec =
    spec && typeof field === 'string' && Object.hasOwn(spec.fields, field)
      ? spec.fields[field]
      : null;
  if (spec && !fieldSpec) errors.field = `must be one of ${Object.keys(spec.fields).join(', ')}`;

  const aggregation = input.aggregation;
  const known = [...AGGREGATIONS, 'first', 'last'];
  const aggOk = typeof aggregation === 'string' && known.includes(aggregation);
  if (!aggOk) errors.aggregation = `must be one of ${known.join(', ')}`;
  else if (aggregation === 'first' || aggregation === 'last') {
    if (spec && !spec.firstLast)
      errors.aggregation = `${aggregation} does not apply to ${spec.table}`;
  } else if (fieldSpec && !fieldSpec.aggregations.includes(aggregation as MetricAggregation)) {
    errors.aggregation = `${aggregation} does not apply to ${String(field)}`;
  }

  let p: number | undefined;
  if (aggregation === 'percentile') {
    if (typeof input.p !== 'number' || !Number.isFinite(input.p) || input.p < 0 || input.p > 1) {
      errors.p = 'percentile needs p between 0 and 1';
    } else p = input.p;
  } else if (input.p !== undefined && input.p !== null) {
    errors.p = 'only valid with the percentile aggregation';
  }

  const filter = validateFilter(input.filter ?? {}, spec, errors);
  const window = validateWindow(input.window ?? { kind: 'all' }, spec, errors);
  if (window.kind === 'lastStint' && filter.stint != null) {
    errors['filter.stint'] = 'cannot be combined with the lastStint window';
  }

  const series = validateSeries(input, spec, filter, window, errors);

  if (Object.keys(errors).length > 0 || !spec || !fieldSpec) return { ok: false, errors };

  // Pace metrics skip in and out laps unless the author says otherwise (explicit null).
  if (source === 'laps' && field === 'lap_time' && filter.validForPace === undefined) {
    filter.validForPace = true;
  }
  const def: MetricDefinition = {
    source: source as MetricSource,
    field: field as string,
    aggregation: aggregation as MetricAggregation,
    filter,
    window,
  };
  if (p !== undefined) def.p = p;
  if (series) Object.assign(def, series);
  return { ok: true, def };
}

/**
 * The series part of a definition (Docs/Specs/overlay-metrics.md). Returns the
 * normalised fields, or null for a single value. Fields stay absent unless set,
 * so a value metric round-trips unchanged.
 */
function validateSeries(
  input: Record<string, unknown>,
  spec: (typeof SOURCES)[MetricSource] | null,
  filter: MetricFilter,
  window: MetricWindow,
  errors: Record<string, string>,
): Pick<MetricDefinition, 'shape' | 'groupBy' | 'rolling' | 'cumulative' | 'limit'> | null {
  const { shape, groupBy, rolling, cumulative, limit } = input;
  if (shape !== undefined && shape !== 'value' && shape !== 'series') {
    errors.shape = 'must be value or series';
    return null;
  }
  if (shape !== 'series') {
    for (const k of ['groupBy', 'rolling', 'cumulative', 'limit'] as const) {
      if (input[k] !== undefined && input[k] !== null)
        errors[k] = 'only valid with the series shape';
    }
    return null;
  }

  const out: Pick<MetricDefinition, 'shape' | 'groupBy' | 'rolling' | 'cumulative' | 'limit'> = {
    shape: 'series',
  };
  if (groupBy !== 'lap' && groupBy !== 'stint') errors.groupBy = 'must be lap or stint';
  else if (spec && !spec.seriesGroups.includes(groupBy as MetricGroupBy)) {
    errors.groupBy = `a series by ${groupBy} is not available on ${spec.table}`;
  } else out.groupBy = groupBy;

  if (rolling !== undefined && rolling !== null) {
    if (groupBy !== 'lap') errors.rolling = 'only valid when grouping by lap';
    else if (
      !Number.isInteger(rolling) ||
      (rolling as number) < 2 ||
      (rolling as number) > MAX_ROLLING
    ) {
      errors.rolling = `must be a whole number from 2 to ${MAX_ROLLING}`;
    } else if (window.kind === 'lastStint')
      errors.rolling = 'cannot be combined with the lastStint window';
    else if (filter.stint != null) errors.rolling = 'cannot be combined with a stint filter';
    else out.rolling = rolling as number;
  }

  if (cumulative !== undefined && cumulative !== null) {
    if (typeof cumulative !== 'boolean') errors.cumulative = 'must be true or false';
    else if (cumulative && rolling !== undefined && rolling !== null)
      errors.cumulative = 'cannot be combined with rolling';
    else if (cumulative) out.cumulative = true;
  }

  if (limit !== undefined && limit !== null) {
    if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_SERIES_LIMIT) {
      errors.limit = `must be a whole number from 1 to ${MAX_SERIES_LIMIT}`;
    } else out.limit = limit as number;
  }

  // A series by stint already is the stint breakdown: a window or a stint filter would only confuse it.
  if (groupBy === 'stint' && (window.kind !== 'all' || filter.stint != null)) {
    errors.groupBy = 'a series by stint takes every stint: use the all window and no stint filter';
  }
  return out;
}

export function validateFilter(
  raw: unknown,
  spec: (typeof SOURCES)[MetricSource] | null,
  errors: Record<string, string>,
): MetricFilter {
  const out: MetricFilter = {};
  if (!isRecord(raw)) {
    errors.filter = 'must be an object';
    return out;
  }
  for (const [k, v] of Object.entries(raw)) {
    const path = `filter.${k}`;
    if (!(FILTER_KEYS as readonly string[]).includes(k)) {
      errors[path] = 'unknown property';
      continue;
    }
    if (v === null || v === undefined) {
      if (v === null) (out as Record<string, unknown>)[k] = null;
      continue;
    }
    if (spec && !spec.filters.includes(k as (typeof FILTER_KEYS)[number])) {
      errors[path] = `not available on ${spec.table}`;
      continue;
    }
    switch (k) {
      case 'carClass':
      case 'carIdx':
        if (!Number.isInteger(v) || (v as number) < 0)
          errors[path] = 'must be a non-negative integer';
        else (out as Record<string, unknown>)[k] = v;
        break;
      case 'driverId':
        if (typeof v !== 'string' || v.length === 0 || v.length > MAX_ID_LENGTH) {
          errors[path] = `must be a string of 1 to ${MAX_ID_LENGTH} characters`;
        } else out.driverId = v;
        break;
      case 'stint':
        if (v === 'last' || (Number.isInteger(v) && (v as number) >= 1))
          out.stint = v as number | 'last';
        else errors[path] = "must be a stint number (1 or more) or 'last'";
        break;
      case 'validForPace':
      case 'validForFuel':
        if (typeof v !== 'boolean') errors[path] = 'must be true or false';
        else (out as Record<string, unknown>)[k] = v;
        break;
    }
  }
  return out;
}

export function validateWindow(
  raw: unknown,
  spec: (typeof SOURCES)[MetricSource] | null,
  errors: Record<string, string>,
): MetricWindow {
  const fallback: MetricWindow = { kind: 'all' };
  if (!isRecord(raw)) {
    errors.window = 'must be an object';
    return fallback;
  }
  for (const k of Object.keys(raw)) {
    if (k !== 'kind' && k !== 'n') errors[`window.${k}`] = 'unknown property';
  }
  switch (raw.kind) {
    case 'all':
      if (raw.n !== undefined) errors['window.n'] = "only valid with kind 'lastN'";
      return fallback;
    case 'lastN':
      if (!Number.isInteger(raw.n) || (raw.n as number) < 1 || (raw.n as number) > MAX_LAST_N) {
        errors['window.n'] = `must be an integer from 1 to ${MAX_LAST_N}`;
        return fallback;
      }
      return { kind: 'lastN', n: raw.n as number };
    case 'lastStint':
      if (raw.n !== undefined) errors['window.n'] = "only valid with kind 'lastN'";
      if (spec && !spec.stintScoped)
        errors['window.kind'] = `lastStint is not available on ${spec.table}`;
      return { kind: 'lastStint' };
    default:
      errors['window.kind'] = "must be 'all', 'lastN' or 'lastStint'";
      return fallback;
  }
}

/** Name and description rules shared by create and update. */
export function validateName(name: unknown, description: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 80) {
    errors.name = 'must be 1 to 80 characters';
  }
  if (description !== undefined && description !== null) {
    if (typeof description !== 'string' || description.length > 500) {
      errors.description = 'must be at most 500 characters';
    }
  }
  return errors;
}

/**
 * The slug of a user's metric: required (from the name when absent), template-safe, and not a built-in's, so
 * `metrics.<slug>` names one metric in its owner's overlays (Docs/Specs/metric-builder.md §1).
 */
export function validateSlug(
  slug: unknown,
  name: string,
): { slug: string; errors: Record<string, string> } {
  if (slug === undefined || slug === null || slug === '')
    return { slug: metricSlugFromName(name), errors: {} };
  if (typeof slug !== 'string' || !METRIC_SLUG_PATTERN.test(slug)) {
    return {
      slug: '',
      errors: {
        slug: 'use lowercase letters, digits and underscores, starting with a letter (40 at most)',
      },
    };
  }
  if (BUILTIN_SLUGS.includes(slug))
    return { slug: '', errors: { slug: "is a built-in metric's slug" } };
  return { slug, errors: {} };
}

/** An alias picks who a user's metric is about, so its definition names no car or driver. */
export function validateTargetFree(def: MetricDefinition): Record<string, string> {
  if (def.filter.carIdx != null)
    return { 'definition.filter.carIdx': 'remove it: an overlay alias picks the car' };
  if (def.filter.driverId != null)
    return { 'definition.filter.driverId': 'remove it: an overlay alias picks the driver' };
  return {};
}
