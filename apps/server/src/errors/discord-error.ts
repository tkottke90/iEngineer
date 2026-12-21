import { HTTPError } from './http.js';
import { isUnavailable } from '../entities/metrics/errors.js';
import { sqlStateOf } from '../utils/sql-errors.utils.js';

// `off`: the server has Discord off (no discord.secretKey), as against `not_found`, no bot connected; both are 404.
export type DiscordErrorCode = 'off' | 'not_found' | 'invalid' | 'conflict' | 'unavailable';

const STATUS: Record<DiscordErrorCode, number> = {
  off: 404,
  not_found: 404,
  invalid: 400,
  conflict: 409,
  unavailable: 503,
};

/**
 * A Discord request that cannot be done (Docs/Specs/discord-core.md §4). The client sees its message, so a message never
 * carries a bot token.
 */
export class DiscordError extends HTTPError {
  readonly isDiscordError = true;
  override readonly expose = true;

  constructor(
    readonly code: DiscordErrorCode,
    message: string,
  ) {
    super(message, STATUS[code]);
    this.name = 'DiscordError';
    this.metadata = { code };
  }
}

// A marker property, not instanceof: a class from a reloaded module is a different class.
export function isDiscordError(e: unknown): e is DiscordError {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { isDiscordError?: unknown }).isDiscordError === true
  );
}

/** A database outage becomes `DiscordError('unavailable')` (503); any other error is returned as is. */
export function toDiscordError(err: unknown): unknown {
  if (isDiscordError(err)) return err;
  if (isUnavailable(err) || /^(08|57P|53)/.test(sqlStateOf(err) ?? '')) {
    return new DiscordError('unavailable', 'The database is not reachable');
  }
  return err;
}
