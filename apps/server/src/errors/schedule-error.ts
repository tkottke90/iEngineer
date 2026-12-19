import { HTTPError } from './http.js';
import { isUnavailable } from '../entities/metrics/errors.js';
import { sqlStateOf } from '../utils/sql-errors.utils.js';

export type ScheduleErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'read_only'
  | 'invalid'
  | 'conflict'
  | 'unavailable';

const STATUS: Record<ScheduleErrorCode, number> = {
  not_found: 404,
  forbidden: 403,
  read_only: 409,
  invalid: 400,
  // An undo a later change blocks, or one already undone (Docs/Specs/schedule-undo-live.md §2).
  conflict: 409,
  unavailable: 503,
};

/** A schedule request that cannot be done (Docs/Specs/schedule-core.md §2, Errors). The client sees its message. */
export class ScheduleError extends HTTPError {
  readonly isScheduleError = true;
  override readonly expose = true;

  constructor(
    readonly code: ScheduleErrorCode,
    message: string,
  ) {
    super(message, STATUS[code]);
    this.name = 'ScheduleError';
    this.metadata = { code };
  }
}

// A marker property, not instanceof: a class from a reloaded module is a different class.
export function isScheduleError(e: unknown): e is ScheduleError {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { isScheduleError?: unknown }).isScheduleError === true
  );
}

/** A database outage becomes `ScheduleError('unavailable')` (503); any other error is returned as is. */
export function toScheduleError(err: unknown): unknown {
  if (isScheduleError(err)) return err;
  // Prisma's errors carry the SQLSTATE as `sqlState`, which isUnavailable does not read.
  if (isUnavailable(err) || /^(08|57P|53)/.test(sqlStateOf(err) ?? '')) {
    return new ScheduleError('unavailable', 'The database is not reachable');
  }
  return err;
}
