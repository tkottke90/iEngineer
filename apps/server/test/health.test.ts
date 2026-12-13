import type { NextFunction, Request, Response } from 'express';
import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { getHealth } from '../src/handlers/health.js';
import { TestTypes } from './helpers/test-types.js';

describe('getHealth', () => {
  let ping: SinonStub;
  let status: SinonStub;
  let json: SinonStub;

  async function callHealth() {
    const req = { app: { redis: { ping } } } as unknown as Request;
    const res = { status } as unknown as Response;
    await getHealth(req, res, stub() as unknown as NextFunction);
  }

  beforeEach(() => {
    ping = stub();
    json = stub();
    status = stub().returns({ json });
  });

  afterEach(() => {
    restore();
  });

  it(`should ping Redis with a 1000 ms timeout ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);

    await callHealth();

    assert.calledOnceWithExactly(ping, 1000);
  });

  it(`should respond 200 when Redis answers the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);

    await callHealth();

    assert.calledOnceWithExactly(status, 200);
  });

  it(`should report status ok and redis up when Redis answers the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);

    await callHealth();

    assert.calledOnceWithExactly(json, { status: 'ok', redis: 'up' });
  });

  it(`should respond 503 when Redis does not answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(false);

    await callHealth();

    assert.calledOnceWithExactly(status, 503);
  });

  it(`should report status degraded and redis down when Redis does not answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(false);

    await callHealth();

    assert.calledOnceWithExactly(json, { status: 'degraded', redis: 'down' });
  });

  it(`should not respond until the ping has settled ${TestTypes.ORCHESTRATION}`, async () => {
    let answer: (up: boolean) => void = () => {};
    ping.returns(new Promise<boolean>((resolve) => (answer = resolve)));

    const pending = callHealth();
    await Promise.resolve();
    const respondedEarly = status.called;
    answer(true);
    await pending;

    expect(respondedEarly).to.equal(false);
    assert.calledOnce(status);
  });
});
