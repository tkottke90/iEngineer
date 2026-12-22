import { BaseError } from '@tkottke90/js-errors';

export class HTTPError extends BaseError {
  name = 'HTTPError';
  /** True when the client should see the message even on a 5xx (error_middleware hides it otherwise). */
  readonly expose: boolean = false;

  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
  }
}

export class BadRequestError extends HTTPError {
  name = 'BadRequestError';

  constructor(message: string) {
    super(message, 400);
  }
}

/** PostgreSQL could not answer a read: 503, with the message shown to the client. */
export class DataUnavailable extends HTTPError {
  name = 'DataUnavailable';
  override readonly expose = true;

  constructor(message = 'The database is not reachable; try again') {
    super(message, 503);
    this.metadata = { code: 'unavailable' };
  }
}
