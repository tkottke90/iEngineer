import { expect } from 'chai';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createDashboardApp } from '../../test/helpers/dashboard-app.js';
import { callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { createDashboardRouter, getDashboard } from './dashboard.js';

const VIEW = { sessionKey: '77:0', carIdx: 3 };

describe('getDashboard', () => {
  afterEach(() => {
    restore();
  });

  it(`should answer with the current dashboard snapshot ${TestTypes.ORCHESTRATION}`, () => {
    const { app } = createDashboardApp();
    const res = { json: stub(), locals: { view: VIEW } } as unknown as Response & {
      json: SinonStub;
    };

    getDashboard({ app } as Request, res, stub() as unknown as NextFunction);

    expect(res.json.firstCall.args[0]).to.include.keys(
      'generatedAt',
      'connection',
      'session',
      'telemetry',
      'camera',
    );
  });
});

describe('createDashboardRouter', () => {
  const allow: RequestHandler = (_req, _res, next) => next();
  const allowLive: RequestHandler = (_req, res, next) => {
    res.locals.view = VIEW;
    next();
  };
  const refuseLive: RequestHandler = (_req, res) =>
    void res.status(404).json({ message: 'No live session' });

  it(`should refuse an anonymous caller ${TestTypes.ORCHESTRATION}`, async () => {
    const router = createDashboardRouter({
      requireUser: refuseUser,
      requireLive: allow,
    }) as unknown as RequestHandler;
    expect(
      (await callRouter(router, createDashboardApp().app as never, 'GET', '/dashboard')).status,
    ).to.equal(401);
  });

  it(`should answer 404 to a caller with no view ${TestTypes.ORCHESTRATION}`, async () => {
    const router = createDashboardRouter({
      requireUser: allow,
      requireLive: refuseLive,
    }) as unknown as RequestHandler;
    expect(
      await callRouter(router, createDashboardApp().app as never, 'GET', '/dashboard'),
    ).to.deep.equal({
      status: 404,
      body: { message: 'No live session' },
    });
  });

  it(`should serve the dashboard to a caller with a view ${TestTypes.ORCHESTRATION}`, async () => {
    const router = createDashboardRouter({
      requireUser: allow,
      requireLive: allowLive,
    }) as unknown as RequestHandler;
    expect(
      (await callRouter(router, createDashboardApp().app as never, 'GET', '/dashboard')).status,
    ).to.equal(200);
  });
});
