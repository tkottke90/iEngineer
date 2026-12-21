import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { isScheduleError, ScheduleError, toScheduleError } from './schedule-error.js';

describe('ScheduleError', () => {
  it(`should take its status from its code ${TestTypes.UNIT}`, () => {
    expect(new ScheduleError('not_found', 'x').statusCode).to.equal(404);
    expect(new ScheduleError('forbidden', 'x').statusCode).to.equal(403);
    expect(new ScheduleError('read_only', 'x').statusCode).to.equal(409);
    expect(new ScheduleError('invalid', 'x').statusCode).to.equal(400);
    expect(new ScheduleError('conflict', 'x').statusCode).to.equal(409);
    expect(new ScheduleError('unavailable', 'x').statusCode).to.equal(503);
  });

  it(`should carry its code to the client ${TestTypes.UNIT}`, () => {
    const err = new ScheduleError('read_only', 'Completed');
    expect(err.metadata).to.deep.equal({ code: 'read_only' });
    expect(err.expose).to.equal(true);
  });

  it(`should be recognised by its marker, not its class ${TestTypes.UNIT}`, () => {
    expect(isScheduleError(new ScheduleError('invalid', 'x'))).to.equal(true);
    expect(isScheduleError({ isScheduleError: true })).to.equal(true);
    expect(isScheduleError(new Error('x'))).to.equal(false);
    expect(isScheduleError(null)).to.equal(false);
  });

  describe('toScheduleError', () => {
    it(`should turn a database outage into unavailable ${TestTypes.UNIT}`, () => {
      const pool = toScheduleError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
      const prisma = toScheduleError(Object.assign(new Error('gone'), { sqlState: '08006' }));
      expect(isScheduleError(pool) && pool.code).to.equal('unavailable');
      expect(isScheduleError(prisma) && prisma.code).to.equal('unavailable');
    });

    it(`should pass any other error through ${TestTypes.UNIT}`, () => {
      const bug = new TypeError('x is undefined');
      const known = new ScheduleError('forbidden', 'x');
      expect(toScheduleError(bug)).to.equal(bug);
      expect(toScheduleError(known)).to.equal(known);
    });
  });
});
