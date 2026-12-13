import { BaseError } from '@tkottke90/js-errors';

/** `BaseError.fromCatch` for any thrown value. fromCatch itself throws on non-objects (`throw 'oops'`), despite its docs. */
export function toBaseError(err: unknown): BaseError {
  return BaseError.fromCatch(
    typeof err === 'object' && err !== null ? err : new Error(String(err)),
  );
}
