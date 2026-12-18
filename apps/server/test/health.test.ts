import type { NextFunction, Request, Response } from 'express';
import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { getHealth } from '../src/handlers/health.js';
import type { PersistenceStats } from '../src/entities/persistence-queue.js';
import { TestTypes } from './helpers/test-types.js';

const STATS: PersistenceStats = {
  queued: 3,
  queuedBoundary: 1,
  queuedSamples: 2,
  written: 40,
  dropped: 0,
  lastError: null,
  lastErrorAt: null,
  lastFlushAt: 1_700_000_000_000,
  healthy: true,
};

const SESSIONS = {
  live: 1,
  open: 1,
  eventLoopP99Ms: 3.2,
  contexts: [{ key: '77:0', base: '77', handlerMs: 12 }],
};

describe('getHealth', () => {
  let ping: SinonStub;
  let pgPing: SinonStub;
  let stats: SinonStub;
  let status: SinonStub;
  let json: SinonStub;

  async function callHealth() {
    const req = {
      app: {
        redis: { ping },
        persistence: { ping: pgPing, stats },
        sessions: { stats: () => SESSIONS },
      },
    } as unknown as Request;
    const res = { status } as unknown as Response;
    await getHealth(req, res, stub() as unknown as NextFunction);
  }

  beforeEach(() => {
    ping = stub();
    pgPing = stub().resolves(true);
    stats = stub().returns(STATS);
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

  it(`should ping PostgreSQL with a 1000 ms timeout ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);

    await callHealth();

    assert.calledOnceWithExactly(pgPing, 1000);
  });

  it(`should respond 200 when Redis answers the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);

    await callHealth();

    assert.calledOnceWithExactly(status, 200);
  });

  it(`should report status ok when Redis and PostgreSQL answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);

    await callHealth();

    assert.calledOnceWithExactly(json, {
      status: 'ok',
      redis: 'up',
      postgres: 'up',
      persistence: STATS,
      sessions: SESSIONS,
    });
  });

  it(`should respond 503 when Redis does not answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(false);

    await callHealth();

    assert.calledOnceWithExactly(status, 503);
  });

  it(`should report status degraded and redis down when Redis does not answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(false);

    await callHealth();

    assert.calledOnceWithExactly(json, {
      status: 'degraded',
      redis: 'down',
      postgres: 'up',
      persistence: STATS,
      sessions: SESSIONS,
    });
  });

  it(`should respond 200 when only PostgreSQL does not answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);
    pgPing.resolves(false);

    await callHealth();

    assert.calledOnceWithExactly(status, 200);
  });

  it(`should report status degraded and postgres down when PostgreSQL does not answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);
    pgPing.resolves(false);

    await callHealth();

    assert.calledOnceWithExactly(json, {
      status: 'degraded',
      redis: 'up',
      postgres: 'down',
      persistence: STATS,
      sessions: SESSIONS,
    });
  });

  it(`should respond 503 when neither Redis nor PostgreSQL answer the ping ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(false);
    pgPing.resolves(false);

    await callHealth();

    assert.calledOnceWithExactly(status, 503);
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

  it(`should not respond until the PostgreSQL ping has settled ${TestTypes.ORCHESTRATION}`, async () => {
    ping.resolves(true);
    let answer: (up: boolean) => void = () => {};
    pgPing.returns(new Promise<boolean>((resolve) => (answer = resolve)));

    const pending = callHealth();
    await Promise.resolve();
    await Promise.resolve();
    const respondedEarly = status.called;
    answer(true);
    await pending;

    expect(respondedEarly).to.equal(false);
    assert.calledOnce(status);
  });
});
