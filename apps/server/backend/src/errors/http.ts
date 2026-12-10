import { BaseError } from '@tkottke90/js-errors'

export class HTTPError extends BaseError {
  name = 'HTTPError';

  constructor(message: string, readonly statusCode: number) {
    super(message);
  }
}

export class BadRequestError extends HTTPError {
  name = 'BadRequestError';

  constructor(message: string) {
    super(message, 400);
  }
}