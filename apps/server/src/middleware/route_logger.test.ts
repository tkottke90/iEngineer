import { EventEmitter } from 'node:events';
import { expect } from 'chai';
import type { NextFunction, Request, Response } from 'express';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { requestLogger } from './route_logger.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The logger is this middleware's output, so the tests check which level it logs at and the structured fields it
// records. The free-text message is left out.
describe('requestLogger', () => {
  let clock: SinonFakeTimers;
  let childLogger: { debug: SinonStub; info: SinonStub };
  let createChildLogger: SinonStub;
  let next: SinonStub;

  function run(method: string, url = '/api/v1/auth/me') {
    const req = {
      method,
      url,
      originalUrl: url,
      app: { logger: { createChildLogger } },
    } as unknown as Request;
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });

    requestLogger(req, res as unknown as Response, next as NextFunction);

    return {
      req,
      close(statusCode: number) {
        res.statusCode = statusCode;
        res.emit('close');
      },
    };
  }

  beforeEach(() => {
    clock = useFakeTimers({ toFake: ['hrtime'] });
    childLogger = { debug: stub(), info: stub() };
    createChildLogger = stub().returns(childLogger);
    next = stub();
  });

  afterEach(() => {
    clock.restore();
    restore();
  });

  it(`should call next once ${TestTypes.UNIT}`, () => {
    run('GET');

    assert.calledOnceWithExactly(next);
  });

  it(`should attach an http child logger to the request ${TestTypes.UNIT}`, () => {
    const { req } = run('GET');

    expect(req.logger).to.equal(childLogger);
    expect(createChildLogger.firstCall.args[0]).to.equal('http');
  });

  it(`should give the child logger a UUID request id ${TestTypes.UNIT}`, () => {
    run('GET');

    expect(createChildLogger.firstCall.args[1].reqId).to.match(UUID_PATTERN);
  });

  it(`should give each request its own id ${TestTypes.UNIT}`, () => {
    run('GET');
    run('GET');

    expect(createChildLogger.firstCall.args[1].reqId).to.not.equal(
      createChildLogger.secondCall.args[1].reqId,
    );
  });

  it(`should log nothing before the response closes ${TestTypes.UNIT}`, () => {
    run('POST');

    assert.notCalled(childLogger.debug);
    assert.notCalled(childLogger.info);
  });

  it(`should record the method, url, status and duration when the response closes ${TestTypes.UNIT}`, () => {
    const request = run('POST', '/api/v1/things?page=2');
    clock.tick(25);

    request.close(201);

    expect(childLogger.info.firstCall.args[1]).to.deep.equal({
      method: 'POST',
      url: '/api/v1/things?page=2',
      durationMs: 25,
      status: 201,
    });
  });

  const levels: Array<[string, number, 'debug' | 'info']> = [
    ['GET', 200, 'debug'],
    ['GET', 304, 'debug'],
    ['HEAD', 200, 'debug'],
    ['GET', 399, 'debug'],
    ['GET', 400, 'info'],
    ['GET', 404, 'info'],
    ['GET', 500, 'info'],
    ['HEAD', 404, 'info'],
    ['POST', 200, 'info'],
    ['PUT', 204, 'info'],
    ['DELETE', 200, 'info'],
    ['POST', 400, 'info'],
  ];

  levels.forEach(([method, status, level]) => {
    it(`should log at ${level} when a ${method} closes with ${status} ${TestTypes.UNIT}`, () => {
      const request = run(method);

      request.close(status);

      assert.calledOnce(childLogger[level]);
      assert.notCalled(childLogger[level === 'debug' ? 'info' : 'debug']);
    });
  });
});
