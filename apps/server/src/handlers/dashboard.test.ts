import { expect } from 'chai';
import type { NextFunction, Request, Response } from 'express';
import { restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createDashboardApp } from '../../test/helpers/dashboard-app.js';
import { getDashboard } from './dashboard.js';

describe('getDashboard', () => {
  afterEach(() => {
    restore();
  });

  it(`should answer with the current dashboard snapshot ${TestTypes.ORCHESTRATION}`, () => {
    const { app } = createDashboardApp();
    const res = { json: stub() } as unknown as Response & { json: SinonStub };

    getDashboard({ app } as Request, res, stub() as unknown as NextFunction);

    expect(res.json.firstCall.args[0]).to.include.keys('generatedAt', 'connection', 'session', 'telemetry', 'camera');
  });
});
