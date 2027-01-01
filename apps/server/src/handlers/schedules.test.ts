import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { JANE } from '../../test/helpers/session-access.js';
import { ScheduleError } from '../errors/schedule-error.js';
import { createSchedulesRouter } from './schedules.js';

const METHODS = [
  'list',
  'create',
  'get',
  'patch',
  'setStatus',
  'copy',
  'remove',
  'removeMember',
  'changes',
  'join',
  'setPosition',
  'updateMine',
  'undo',
  'restore',
  'applyPlan',
  'linkSessions',
  'link',
  'unlink',
  'goLive',
  'endRace',
  'setFairShareOptOut',
  'setPin',
  'replan',
] as const;

describe('schedule routes', () => {
  let schedules: Record<(typeof METHODS)[number], SinonStub>;
  let app: Record<string, unknown>;

  const router = (requireUser: RequestHandler = asUser(JANE)) =>
    createSchedulesRouter({ requireUser }) as unknown as Parameters<typeof callRouter>[0];

  beforeEach(() => {
    schedules = Object.fromEntries(
      METHODS.map((m) => [m, stub().resolves({ id: 4 })]),
    ) as typeof schedules;
    app = { schedules };
  });

  afterEach(() => restore());

  it(`should refuse a request without a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router(refuseUser), app, 'GET', '/');
    expect(res.status).to.equal(401);
  });

  it(`should list the caller's schedules ${TestTypes.ORCHESTRATION}`, async () => {
    schedules.list.resolves([]);
    const res = await callRouter(router(), app, 'GET', '/');
    expect(res.status).to.equal(200);
    expect(schedules.list.firstCall.args).to.deep.equal([JANE.id]);
  });

  it(`should create a schedule with 201 ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router(), app, 'POST', '/');
    expect(res.status).to.equal(201);
    expect(schedules.create.firstCall.args).to.deep.equal([JANE.id]);
  });

  it(`should join by token rather than read "join" as an id ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router(), app, 'POST', '/join/k3T9xQ2mPa7v');
    expect(res.status).to.equal(200);
    expect(schedules.join.firstCall.args).to.deep.equal(['k3T9xQ2mPa7v', JANE.id]);
  });

  it(`should read one schedule by its numeric id ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'GET', '/4');
    expect(schedules.get.firstCall.args).to.deep.equal([4, JANE.id]);
    const bad = await callRouter(router(), app, 'GET', '/four');
    expect(bad.status).to.equal(400);
  });

  it(`should pass a valid patch and refuse an invalid one ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'PATCH', '/4', { body: { stintMin: 60, event: null } });
    expect(schedules.patch.firstCall.args).to.deep.equal([
      4,
      JANE.id,
      { stintMin: 60, event: null },
    ]);

    const res = await callRouter(router(), app, 'PATCH', '/4', { body: { stintMin: 2 } });
    expect(res.status).to.equal(400);
    const unknown = await callRouter(router(), app, 'PATCH', '/4', { body: { status: 'live' } });
    expect(unknown.status).to.equal(400);
    expect(schedules.patch.calledOnce).to.equal(true);
  });

  it(`should take only the hand-set statuses ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'PUT', '/4/status', { body: { status: 'final' } });
    expect(schedules.setStatus.firstCall.args).to.deep.equal([4, JANE.id, 'final']);
    const res = await callRouter(router(), app, 'PUT', '/4/status', { body: { status: 'live' } });
    expect(res.status).to.equal(400);
  });

  it(`should copy with 201 and delete with 204 ${TestTypes.ORCHESTRATION}`, async () => {
    expect((await callRouter(router(), app, 'POST', '/4/copy')).status).to.equal(201);
    expect((await callRouter(router(), app, 'DELETE', '/4')).status).to.equal(204);
    expect(schedules.remove.firstCall.args).to.deep.equal([4, JANE.id]);
  });

  it(`should remove a member by user id ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'DELETE', '/4/members/12');
    expect(schedules.removeMember.firstCall.args).to.deep.equal([4, JANE.id, 12]);
  });

  it(`should set a position from the slot, the role and the body ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'PUT', '/4/positions/7/spotter', { body: { userId: 2 } });
    expect(schedules.setPosition.firstCall.args).to.deep.equal([4, JANE.id, 7, 'spotter', 2]);
    await callRouter(router(), app, 'PUT', '/4/positions/7/driver', { body: { userId: null } });
    expect(schedules.setPosition.secondCall.args).to.deep.equal([4, JANE.id, 7, 'driver', null]);
  });

  it(`should refuse a bad role, slot or body for a position ${TestTypes.ORCHESTRATION}`, async () => {
    for (const [path, body] of [
      ['/4/positions/7/pilot', { userId: 2 }],
      ['/4/positions/0/driver', { userId: 2 }],
      ['/4/positions/7/driver', {}],
      ['/4/positions/7/driver', { userId: '2' }],
    ] as const) {
      const res = await callRouter(router(), app, 'PUT', path, { body });
      expect(res.status, `${path} ${JSON.stringify(body)}`).to.equal(400);
    }
    expect(schedules.setPosition.called).to.equal(false);
  });

  it(`should change only the caller's own settings ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'PATCH', '/4/me', { body: { alertLeadMin: 15 } });
    expect(schedules.updateMine.firstCall.args).to.deep.equal([4, JANE.id, { alertLeadMin: 15 }]);
    const empty = await callRouter(router(), app, 'PATCH', '/4/me', { body: {} });
    expect(empty.status).to.equal(400);
    const other = await callRouter(router(), app, 'PATCH', '/4/me', { body: { userId: 2 } });
    expect(other.status).to.equal(400);
  });

  it(`should answer the schedule's actuals for the caller ${TestTypes.ORCHESTRATION}`, async () => {
    const actualsFor = stub().resolves({ session: '9001:2' });
    app.scheduleActuals = { actualsFor };
    const res = await callRouter(router(), app, 'GET', '/4/actuals');
    expect(actualsFor.firstCall.args).to.deep.equal([4, JANE.id]);
    expect(res.body).to.deep.equal({ session: '9001:2' });
  });

  it(`should apply a way to adjust, and refuse a body that is not one ${TestTypes.ORCHESTRATION}`, async () => {
    const good = {
      suggestion: 'change_now',
      basedOn: '12',
      slots: [{ n: 1, startMin: 0, endMin: 60 }],
      positions: [{ slotNo: 1, role: 'driver', userId: null }],
    };
    const res = await callRouter(router(), app, 'POST', '/4/replan', { body: good });
    expect(res.status).to.equal(200);
    expect(schedules.replan.firstCall.args).to.deep.equal([4, JANE.id, good]);
    for (const body of [
      { ...good, suggestion: 'wait' },
      { ...good, basedOn: 'x' },
      { ...good, slots: [] },
      { ...good, slots: [{ n: 0, startMin: 0, endMin: 60 }] },
      { ...good, extra: 1 },
    ]) {
      const bad = await callRouter(router(), app, 'POST', '/4/replan', { body });
      expect(bad.status, JSON.stringify(body)).to.equal(400);
    }
  });

  it(`should pin a slot, and refuse a body or slot that is not one ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router(), app, 'PUT', '/4/pins/7', { body: { pinned: true } });
    expect(res.status).to.equal(200);
    expect(schedules.setPin.firstCall.args).to.deep.equal([4, JANE.id, 7, true]);
    for (const [path, body] of [
      ['/4/pins/7', {}],
      ['/4/pins/7', { pinned: 'yes' }],
      ['/4/pins/0', { pinned: true }],
    ] as const) {
      const bad = await callRouter(router(), app, 'PUT', path, { body });
      expect(bad.status, `${path} ${JSON.stringify(body)}`).to.equal(400);
    }
  });

  it(`should answer the schedule's forecast for the caller ${TestTypes.ORCHESTRATION}`, async () => {
    const forecastFor = stub().resolves({ basis: 'plan' });
    app.scheduleForecast = { forecastFor };
    const res = await callRouter(router(), app, 'GET', '/4/forecast');
    expect(forecastFor.firstCall.args).to.deep.equal([4, JANE.id]);
    expect(res.body).to.deep.equal({ basis: 'plan' });
  });

  it(`should opt a driver out of the fair share, and refuse a body that is not one ${TestTypes.ORCHESTRATION}`, async () => {
    const path = '/4/members/2/fair-share';
    const res = await callRouter(router(), app, 'PUT', path, { body: { optOut: true } });
    expect(res.status).to.equal(200);
    expect(schedules.setFairShareOptOut.firstCall.args).to.deep.equal([4, JANE.id, 2, true]);
    for (const body of [{}, { optOut: 'yes' }, { optOut: true, extra: 1 }]) {
      const bad = await callRouter(router(), app, 'PUT', path, { body });
      expect(bad.status, JSON.stringify(body)).to.equal(400);
    }
    expect(schedules.setFairShareOptOut.calledOnce).to.equal(true);
  });

  describe('corrections (Docs/Specs/schedule-corrections.md)', () => {
    let correct: SinonStub;
    const STOP = '2027-01-23T13:00:00.000Z';

    beforeEach(() => {
      correct = stub().resolves({ session: '9001:2' });
      app.scheduleActuals = { correct };
    });

    const put = (body: unknown) => callRouter(router(), app, 'PUT', '/4/corrections', { body });

    it(`should set a correction and answer the actuals ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await put({ target: 'stint', key: '7', field: 'driver', value: 2 });
      expect(res.status).to.equal(200);
      expect(res.body).to.deep.equal({ session: '9001:2' });
      expect(correct.firstCall.args).to.deep.equal([
        4,
        JANE.id,
        { target: 'stint', key: '7', field: 'driver' },
        2,
      ]);
    });

    it(`should accept each field's value on its own target ${TestTypes.ORCHESTRATION}`, async () => {
      for (const body of [
        { target: 'stint', key: '7', field: 'start', value: STOP },
        { target: 'stint', key: '7', field: 'end', value: STOP },
        { target: 'stint', key: '7', field: 'slot', value: 5 },
        { target: 'period', key: '7', field: 'spotter', value: 3 },
        { target: 'stop', key: STOP, field: 'kind', value: 'driver_change' },
        { target: 'stop', key: STOP, field: 'kind', value: 'tow' },
        { target: 'stop', key: STOP, field: 'repair', value: false },
      ]) {
        expect((await put(body)).status, JSON.stringify(body)).to.equal(200);
      }
    });

    it(`should refuse a value, key or target that does not fit the field ${TestTypes.ORCHESTRATION}`, async () => {
      for (const body of [
        { target: 'stint', key: '7', field: 'driver', value: 'Ben' },
        { target: 'stint', key: '7', field: 'driver', value: null },
        { target: 'stint', key: '7', field: 'start', value: 'yesterday' },
        { target: 'stint', key: '7', field: 'slot', value: 0 },
        { target: 'stop', key: STOP, field: 'kind', value: 'pit' },
        { target: 'stop', key: STOP, field: 'repair', value: 'yes' },
        { target: 'stop', key: '7', field: 'kind', value: 'repair' },
        { target: 'stint', key: 'seven', field: 'driver', value: 2 },
        { target: 'stop', key: STOP, field: 'driver', value: 2 },
        { target: 'period', key: '7', field: 'colour', value: 2 },
        { target: 'stint', key: '7', field: 'driver', value: 2, extra: 1 },
      ]) {
        expect((await put(body)).status, JSON.stringify(body)).to.equal(400);
      }
      expect(correct.called).to.equal(false);
    });

    it(`should put a value back to telemetry ${TestTypes.ORCHESTRATION}`, async () => {
      const key = { target: 'stop', key: STOP, field: 'kind' };
      const res = await callRouter(router(), app, 'DELETE', '/4/corrections', { body: key });
      expect(res.status).to.equal(200);
      expect(correct.firstCall.args).to.deep.equal([4, JANE.id, key, null]);
      const bad = await callRouter(router(), app, 'DELETE', '/4/corrections', {
        body: { ...key, value: 'repair' },
      });
      expect(bad.status).to.equal(400);
    });

    it(`should pass a refusal on ${TestTypes.ORCHESTRATION}`, async () => {
      correct.rejects(new ScheduleError('read_only', 'This schedule is completed'));
      const res = await put({ target: 'stint', key: '7', field: 'driver', value: 2 });
      expect(res.status).to.equal(409);
    });
  });

  it(`should link, unlink and run the race's lifecycle ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'GET', '/4/link/sessions');
    expect(schedules.linkSessions.firstCall.args).to.deep.equal([4, JANE.id]);
    await callRouter(router(), app, 'PUT', '/4/link', { body: { sessionBase: '9001' } });
    expect(schedules.link.firstCall.args).to.deep.equal([4, JANE.id, { sessionBase: '9001' }]);
    await callRouter(router(), app, 'PUT', '/4/link', { body: { next: true } });
    expect(schedules.link.secondCall.args[2]).to.deep.equal({ next: true });
    for (const bad of [
      {},
      { sessionBase: '9001', next: true },
      { next: false },
      { sessionBase: 'a b' },
    ]) {
      const res = await callRouter(router(), app, 'PUT', '/4/link', { body: bad });
      expect(res.status, JSON.stringify(bad)).to.equal(400);
    }
    await callRouter(router(), app, 'DELETE', '/4/link');
    expect(schedules.unlink.firstCall.args).to.deep.equal([4, JANE.id]);
    await callRouter(router(), app, 'POST', '/4/go-live');
    expect(schedules.goLive.firstCall.args).to.deep.equal([4, JANE.id]);
    await callRouter(router(), app, 'POST', '/4/end-race', { body: { name: 'Daytona 24' } });
    expect(schedules.endRace.firstCall.args).to.deep.equal([4, JANE.id, 'Daytona 24']);
    const res = await callRouter(router(), app, 'POST', '/4/end-race', { body: {} });
    expect(res.status).to.equal(400);
  });

  it(`should apply a generated plan, refusing a body that is not one ${TestTypes.ORCHESTRATION}`, async () => {
    const body = {
      mode: 'fill',
      candidate: 'even',
      basedOn: '7',
      positions: [{ slotNo: 1, role: 'driver', userId: 2 }],
    };
    await callRouter(router(), app, 'POST', '/4/plan', { body });
    expect(schedules.applyPlan.firstCall.args).to.deep.equal([4, JANE.id, body]);
    for (const bad of [
      { ...body, mode: 'all' },
      { ...body, candidate: 'best' },
      { ...body, basedOn: 'x' },
      { ...body, positions: [{ slotNo: 0, role: 'driver', userId: 2 }] },
      { ...body, positions: [{ slotNo: 1, role: 'pilot', userId: 2 }] },
      { ...body, extra: true },
    ]) {
      const res = await callRouter(router(), app, 'POST', '/4/plan', { body: bad });
      expect(res.status, JSON.stringify(bad)).to.equal(400);
    }
    schedules.applyPlan.rejects(new ScheduleError('conflict', 'The plan changed.'));
    const res = await callRouter(router(), app, 'POST', '/4/plan', { body });
    expect(res.status).to.equal(409);
  });

  it(`should undo and restore by group id ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'POST', '/4/undo', { body: { groupId: '17' } });
    expect(schedules.undo.firstCall.args).to.deep.equal([4, JANE.id, 17n]);
    await callRouter(router(), app, 'POST', '/4/restore', { body: { to: '12' } });
    expect(schedules.restore.firstCall.args).to.deep.equal([4, JANE.id, 12n]);
    for (const body of [{ groupId: 17 }, { groupId: 'x' }, {}]) {
      const res = await callRouter(router(), app, 'POST', '/4/undo', { body });
      expect(res.status, JSON.stringify(body)).to.equal(400);
    }
  });

  it(`should answer a blocked undo with 409 conflict and its reason ${TestTypes.ORCHESTRATION}`, async () => {
    schedules.undo.rejects(
      new ScheduleError('conflict', "Ben changed slot 7's driver after this. Undo that first."),
    );
    const res = await callRouter(router(), app, 'POST', '/4/undo', { body: { groupId: '5' } });
    expect(res.status).to.equal(409);
    expect(JSON.stringify(res.body)).to.contain("Ben changed slot 7's driver after this.");
  });

  it(`should page the change log back or forward with a bigint cursor ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'GET', '/4/changes', { query: { before: '123', limit: '20' } });
    expect(schedules.changes.firstCall.args).to.deep.equal([
      4,
      JANE.id,
      { before: 123n, after: null },
      20,
    ]);
    await callRouter(router(), app, 'GET', '/4/changes', { query: { after: '9' } });
    expect(schedules.changes.secondCall.args).to.deep.equal([
      4,
      JANE.id,
      { before: null, after: 9n },
      50,
    ]);
    const bad = await callRouter(router(), app, 'GET', '/4/changes', { query: { before: 'x' } });
    expect(bad.status).to.equal(400);
    const both = await callRouter(router(), app, 'GET', '/4/changes', {
      query: { before: '5', after: '2' },
    });
    expect(both.status).to.equal(400);
  });

  it(`should answer a schedule error with its status and code ${TestTypes.ORCHESTRATION}`, async () => {
    schedules.get.rejects(new ScheduleError('forbidden', 'Only the schedule’s owner can do that'));
    const res = await callRouter(router(), app, 'GET', '/4');
    expect(res.status).to.equal(403);
    expect(res.body).to.deep.equal({
      message: 'Only the schedule’s owner can do that',
      details: { code: 'forbidden' },
    });
  });

  it(`should show the client a 503 when the database is down ${TestTypes.ORCHESTRATION}`, async () => {
    schedules.list.rejects(new ScheduleError('unavailable', 'The database is not reachable'));
    const res = await callRouter(router(), app, 'GET', '/');
    expect(res.status).to.equal(503);
    expect((res.body as { message: string }).message).to.equal('The database is not reachable');
  });
});
