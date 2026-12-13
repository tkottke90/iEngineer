import { expect } from 'chai';
import type { NextFunction, Request, Response } from 'express';
import { assert, stub, type SinonStub } from 'sinon';
import { z } from 'zod';
import { TestTypes } from '../../test/helpers/test-types.js';
import { BadRequestError } from '../errors/http.js';
import {
  ZodBodyValidator,
  ZodIdValidator,
  ZodParamValidator,
  ZodQueryValidator,
} from './validation.js';

const schema = z.object({ name: z.string(), laps: z.coerce.number().int() });
const res = {} as Response;

/** The error the middleware passed to next(). */
function forwarded(next: SinonStub): BadRequestError {
  return next.firstCall.args[0];
}

describe('ZodBodyValidator', () => {
  let next: SinonStub;

  beforeEach(() => {
    next = stub();
  });

  it(`should call next with no error when the body matches ${TestTypes.UNIT}`, () => {
    const req = { body: { name: 'Spa', laps: 10 } } as Request;

    ZodBodyValidator(schema)(req, res, next as NextFunction);

    assert.calledOnceWithExactly(next);
  });

  it(`should replace the body with the parsed value when the body matches ${TestTypes.UNIT}`, () => {
    const req = { body: { name: 'Spa', laps: '10', unknown: true } } as Request;

    ZodBodyValidator(schema)(req, res, next as NextFunction);

    expect(req.body).to.deep.equal({ name: 'Spa', laps: 10 });
  });

  it(`should forward a BadRequestError when the body does not match ${TestTypes.UNIT}`, () => {
    const req = { body: { name: 'Spa' } } as Request;

    ZodBodyValidator(schema)(req, res, next as NextFunction);

    expect(forwarded(next)).to.be.an.instanceOf(BadRequestError);
  });

  it(`should count every issue in the message when several fields are invalid ${TestTypes.UNIT}`, () => {
    const req = { body: {} } as Request;

    ZodBodyValidator(schema)(req, res, next as NextFunction);

    expect(forwarded(next).message).to.equal('Validation failed: 2 errors detected in body');
  });

  it(`should put the zod issues in the error metadata when the body does not match ${TestTypes.UNIT}`, () => {
    const req = { body: { name: 'Spa' } } as Request;

    ZodBodyValidator(schema)(req, res, next as NextFunction);

    expect(forwarded(next).metadata).to.deep.equal([
      {
        expected: 'number',
        code: 'invalid_type',
        received: 'NaN',
        path: ['laps'],
        message: 'Invalid input: expected number, received NaN',
      },
    ]);
  });

  it(`should leave the body unchanged when it does not match ${TestTypes.UNIT}`, () => {
    const req = { body: { name: 'Spa' } } as Request;

    ZodBodyValidator(schema)(req, res, next as NextFunction);

    expect(req.body).to.deep.equal({ name: 'Spa' });
  });

  it(`should forward a generic BadRequestError when the schema throws a non-zod error ${TestTypes.UNIT}`, () => {
    const throwing = z.object({
      name: z.string().transform(() => {
        throw new Error('boom');
      }),
    });
    const req = { body: { name: 'Spa' } } as Request;

    ZodBodyValidator(throwing)(req, res, next as NextFunction);

    expect(forwarded(next)).to.be.an.instanceOf(BadRequestError);
    expect(forwarded(next).message).to.equal('Validation Failed');
    expect(forwarded(next).metadata).to.deep.equal({});
  });
});

describe('ZodQueryValidator', () => {
  let next: SinonStub;

  /** Express 5 defines req.query as a getter with no setter. */
  function requestWithQuery(query: Record<string, unknown>): Request {
    const req = {} as Request;
    Object.defineProperty(req, 'query', { get: () => query, configurable: true, enumerable: true });
    return req;
  }

  beforeEach(() => {
    next = stub();
  });

  it(`should call next with no error when the query matches ${TestTypes.UNIT}`, () => {
    ZodQueryValidator(schema)(
      requestWithQuery({ name: 'Spa', laps: '10' }),
      res,
      next as NextFunction,
    );

    assert.calledOnceWithExactly(next);
  });

  it(`should replace the getter-only query with the parsed value when the query matches ${TestTypes.UNIT}`, () => {
    const req = requestWithQuery({ name: 'Spa', laps: '10' });

    ZodQueryValidator(schema)(req, res, next as NextFunction);

    expect(req.query).to.deep.equal({ name: 'Spa', laps: 10 });
  });

  it(`should leave the replaced query writable ${TestTypes.UNIT}`, () => {
    const req = requestWithQuery({ name: 'Spa', laps: '10' });

    ZodQueryValidator(schema)(req, res, next as NextFunction);
    req.query = { name: 'Monza' };

    expect(req.query).to.deep.equal({ name: 'Monza' });
  });

  it(`should forward a BadRequestError naming the query params when the query does not match ${TestTypes.UNIT}`, () => {
    ZodQueryValidator(schema)(requestWithQuery({ name: 'Spa' }), res, next as NextFunction);

    expect(forwarded(next)).to.be.an.instanceOf(BadRequestError);
    expect(forwarded(next).message).to.equal(
      'Validation failed: 1 errors detected in query params',
    );
  });

  it(`should put the zod issues in the error metadata when the query does not match ${TestTypes.UNIT}`, () => {
    ZodQueryValidator(schema)(requestWithQuery({ laps: '10' }), res, next as NextFunction);

    expect(forwarded(next).metadata).to.have.length(1);
    expect(
      (forwarded(next).metadata as unknown as Array<{ path: string[] }>)[0].path,
    ).to.deep.equal(['name']);
  });
});

describe('ZodParamValidator', () => {
  let next: SinonStub;

  beforeEach(() => {
    next = stub();
  });

  it(`should replace the params with the parsed value when they match ${TestTypes.UNIT}`, () => {
    const req = { params: { name: 'Spa', laps: '10' } } as unknown as Request;

    ZodParamValidator(schema)(req, res, next as NextFunction);

    expect(req.params).to.deep.equal({ name: 'Spa', laps: 10 });
    assert.calledOnceWithExactly(next);
  });

  it(`should forward a BadRequestError naming the url params when they do not match ${TestTypes.UNIT}`, () => {
    const req = { params: { name: 'Spa', laps: 'ten' } } as unknown as Request;

    ZodParamValidator(schema)(req, res, next as NextFunction);

    expect(forwarded(next)).to.be.an.instanceOf(BadRequestError);
    expect(forwarded(next).message).to.equal('Validation failed: 1 errors detected in url params');
  });
});

describe('ZodIdValidator', () => {
  let next: SinonStub;

  beforeEach(() => {
    next = stub();
  });

  it(`should convert the id param to a number when it is an integer string ${TestTypes.UNIT}`, () => {
    const req = { params: { id: '42' } } as unknown as Request;

    ZodIdValidator()(req, res, next as NextFunction);

    expect(req.params.id).to.equal(42);
    assert.calledOnceWithExactly(next);
  });

  it(`should validate the named param when an idField is given ${TestTypes.UNIT}`, () => {
    const req = { params: { id: 'untouched', carIdx: '7' } } as unknown as Request;

    ZodIdValidator('carIdx')(req, res, next as NextFunction);

    expect(req.params).to.deep.equal({ id: 'untouched', carIdx: 7 });
  });

  const invalid: Array<[string, Record<string, string>]> = [
    ['not a number', { id: 'abc' }],
    ['a decimal', { id: '4.5' }],
    ['missing', {}],
  ];

  invalid.forEach(([label, params]) => {
    it(`should forward a BadRequestError naming the param when the id is ${label} ${TestTypes.UNIT}`, () => {
      const req = { params } as unknown as Request;

      ZodIdValidator()(req, res, next as NextFunction);

      expect(forwarded(next)).to.be.an.instanceOf(BadRequestError);
      expect(forwarded(next).message).to.match(/^Invalid id: /);
    });
  });

  it(`should name the custom field in the message when an idField is given ${TestTypes.UNIT}`, () => {
    const req = { params: { carIdx: 'abc' } } as unknown as Request;

    ZodIdValidator('carIdx')(req, res, next as NextFunction);

    expect(forwarded(next).message).to.equal(
      'Invalid carIdx: Invalid input: expected number, received NaN',
    );
  });
});
