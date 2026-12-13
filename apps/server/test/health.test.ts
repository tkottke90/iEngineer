import type { NextFunction, Request, Response } from 'express';
import { assert, stub } from 'sinon';
import { getHealth } from '../src/handlers/health.js';
import { TestTypes } from './helpers/test-types.js';

describe('getHealth', () => {
  it(`should respond 200 with status ok ${TestTypes.UNIT}`, () => {
    const json = stub();
    const status = stub().returns({ json });
    const res = { status } as unknown as Response;

    getHealth({} as Request, res, stub() as unknown as NextFunction);

    assert.calledOnceWithExactly(status, 200);
    assert.calledOnceWithExactly(json, { status: 'ok' });
  });
});
