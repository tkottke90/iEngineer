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
