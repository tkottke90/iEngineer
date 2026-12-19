import type { NextFunction, Request, Response } from 'express';
import { BaseError } from '@tkottke90/js-errors';
import { assert, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { BadRequestError, HTTPError } from '../errors/http.js';
import { error_middleware } from './error_handler.js';

class StatusError extends BaseError {
  override name = 'StatusError';

  constructor(
    message: string,
    readonly statusCode: unknown,
  ) {
    super(message);
  }
}

describe('error_middleware', () => {
  let status: SinonStub;
  let json: SinonStub;
  let next: SinonStub;
  let logger: { error: SinonStub; warn: SinonStub };
  let req: Request;
  let res: Response;

  function handle(err: unknown) {
    error_middleware(err, req, res, next as unknown as NextFunction);
  }

  beforeEach(() => {
    json = stub();
    status = stub().returns({ json });
    next = stub();
    logger = { error: stub(), warn: stub() };
    req = { method: 'POST', originalUrl: '/api/v1/things', logger } as unknown as Request;
    res = { status, headersSent: false } as unknown as Response;
  });

  describe('client errors', () => {
    it(`should respond with the status of an HTTPError ${TestTypes.UNIT}`, () => {
      handle(new HTTPError('Gone', 410));

      assert.calledOnceWithExactly(status, 410);
    });

    it(`should send the message and metadata of an HTTPError ${TestTypes.UNIT}`, () => {
      const error = new BadRequestError('Validation failed: 1 errors detected in body');
      error.metadata = { issues: [{ path: ['name'], message: 'Required' }] };

      handle(error);

      assert.calledOnceWithExactly(json, {
        message: 'Validation failed: 1 errors detected in body',
        details: { issues: [{ path: ['name'], message: 'Required' }] },
      });
    });

    it(`should honour a statusCode property on any BaseError ${TestTypes.UNIT}`, () => {
      handle(new StatusError('Too many requests', 429));

      assert.calledOnceWithExactly(status, 429);
    });

    it(`should honour a statusCode in BaseError metadata ${TestTypes.UNIT}`, () => {
      handle(new BaseError('Conflict', { statusCode: 409 }));

      assert.calledOnceWithExactly(status, 409);
    });

    it(`should honour a statusCode on a plain Error ${TestTypes.UNIT}`, () => {
      handle(
        Object.assign(new Error('Unexpected token } in JSON'), {
          statusCode: 400,
          type: 'entity.parse.failed',
        }),
      );

      assert.calledOnceWithExactly(status, 400);
      assert.calledOnceWithExactly(json, {
        message: 'Unexpected token } in JSON',
        details: { type: 'entity.parse.failed' },
      });
    });

    it(`should send empty details when the error has no metadata ${TestTypes.UNIT}`, () => {
      handle(new BadRequestError('Bad'));

      assert.calledOnceWithExactly(json, { message: 'Bad', details: {} });
    });
  });

  describe('server errors', () => {
    it(`should respond 500 when the error has no statusCode ${TestTypes.UNIT}`, () => {
      handle(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

      assert.calledOnceWithExactly(status, 500);
    });

    it(`should hide the message of a server error from the client ${TestTypes.UNIT}`, () => {
      handle(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

      assert.calledOnceWithExactly(json, { message: 'Internal server error' });
    });

    it(`should send the message and details of a 5xx HTTPError that exposes them ${TestTypes.UNIT}`, () => {
      class ExposedError extends HTTPError {
        override readonly expose = true;
      }
      const error = new ExposedError('the database is not reachable', 503);
      error.metadata = { code: 'unavailable', errors: {} };

      handle(error);

      assert.calledOnceWithExactly(status, 503);
      assert.calledOnceWithExactly(json, {
        message: 'the database is not reachable',
        details: { code: 'unavailable', errors: {} },
      });
    });

    it(`should still log a 5xx that exposes its message as an error ${TestTypes.UNIT}`, () => {
      class ExposedError extends HTTPError {
        override readonly expose = true;
      }

      handle(new ExposedError('the metric took too long to evaluate', 504));

      assert.calledOnce(logger.error);
    });

    it(`should hide the message of a 5xx HTTPError that does not expose it ${TestTypes.UNIT}`, () => {
      handle(new HTTPError('Upstream down', 503));

      assert.calledOnceWithExactly(json, { message: 'Internal server error' });
    });

    it(`should honour a 5xx statusCode ${TestTypes.UNIT}`, () => {
      handle(new StatusError('Upstream down', 503));

      assert.calledOnceWithExactly(status, 503);
      assert.calledOnceWithExactly(json, { message: 'Internal server error' });
    });

    for (const statusCode of [200, 302, 399, 600, 404.5, '404', null]) {
      it(`should respond 500 when the statusCode is ${JSON.stringify(statusCode)} ${TestTypes.UNIT}`, () => {
        handle(new StatusError('Odd status', statusCode));

        assert.calledOnceWithExactly(status, 500);
      });
    }

    for (const thrown of ['oops', 42, null, undefined]) {
      it(`should respond 500 when ${JSON.stringify(thrown)} is passed as the error ${TestTypes.UNIT}`, () => {
        handle(thrown);

        assert.calledOnceWithExactly(status, 500);
        assert.calledOnceWithExactly(json, { message: 'Internal server error' });
      });
    }
  });

  // Errors from app-level middleware (auth, static files) arrive before the /api request logger is attached.
  it(`should still respond when the request has no logger of its own ${TestTypes.UNIT}`, () => {
    req = {
      method: 'GET',
      originalUrl: '/',
      app: { logger: { error: stub(), warn: stub() } },
    } as unknown as Request;

    handle(new Error('boom'));

    assert.calledOnceWithExactly(status, 500);
  });

  it(`should hand the error to Express when the response has started ${TestTypes.UNIT}`, () => {
    const error = new Error('stream broke');
    res = { status, headersSent: true } as unknown as Response;

    handle(error);

    assert.calledOnceWithExactly(next, error);
    assert.notCalled(status);
  });
});
