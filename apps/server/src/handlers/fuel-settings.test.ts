import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { JANE } from '../../test/helpers/session-access.js';
import { FuelSettingsError } from '../entities/fuel-settings.js';
import { createFuelSettingsRouter } from './fuel-settings.js';

const SESSION = { player_car_name: 'Dallara P217 LMP2', track_name: 'daytona 2011 road' };

describe('fuel settings routes', () => {
  let load: SinonStub;
  let save: SinonStub;
  let app: Record<string, unknown>;

  const appWith = (sessionInfo: unknown, tankCapacity: number | null = 75) => ({
    fuelSettings: { load, save },
    sessionMembership: { liveViewOf: async () => ({ sessionKey: '77:0', carIdx: 3 }) },
    sessions: {
      get: (key: string) =>
        key === '77:0'
          ? {
              telemetry: { sessionInfo },
              pipeline: {
                analysisOf: () => ({ strategy: { snapshot: () => ({ fuel: { tankCapacity } }) } }),
              },
              carTelemetry: () => ({ sessionInfo }),
              playerAnalysis: () => ({
                strategy: { snapshot: () => ({ fuel: { tankCapacity } }) },
              }),
            }
          : null,
    },
  });
  const router = (requireUser: RequestHandler = asUser(JANE)) =>
    createFuelSettingsRouter({ requireUser }) as unknown as Parameters<typeof callRouter>[0];

  beforeEach(() => {
    load = stub();
    save = stub();
    app = appWith(SESSION);
  });

  afterEach(() => restore());

  it(`should refuse a request without a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router(refuseUser), app, 'GET', '/current');
    expect(res.status).to.equal(401);
  });

  describe('GET /current', () => {
    it(`should return the session's car, track and setting ${TestTypes.ORCHESTRATION}`, async () => {
      load.resolves({ fuelPerLap: 2.41, stopFill: null });
      const res = await callRouter(router(), app, 'GET', '/current');
      expect(res.status).to.equal(200);
      expect(res.body).to.deep.equal({ ...SESSION_DTO, fuelPerLap: 2.41, stopFill: null });
      assert.calledOnceWithExactly(load, 'Dallara P217 LMP2', 'daytona 2011 road');
    });

    it(`should return null values when the car and track have no setting ${TestTypes.ORCHESTRATION}`, async () => {
      load.resolves(null);
      const res = await callRouter(router(), app, 'GET', '/current');
      expect(res.body).to.deep.equal({ ...SESSION_DTO, fuelPerLap: null, stopFill: null });
    });

    it(`should answer 409 when no session is running ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await callRouter(router(), appWith(null), 'GET', '/current');
      expect(res.status).to.equal(409);
      assert.notCalled(load);
    });
  });

  describe('PUT /current', () => {
    const put = (body: unknown, a = app) => callRouter(router(), a, 'PUT', '/current', { body });

    it(`should save the setting with the signed-in user's name ${TestTypes.ORCHESTRATION}`, async () => {
      save.resolves({ fuelPerLap: 2.5, stopFill: 50 });
      const res = await put({ fuelPerLap: 2.5, stopFill: 50 });
      expect(res.status).to.equal(200);
      expect(res.body).to.deep.equal({ ...SESSION_DTO, fuelPerLap: 2.5, stopFill: 50 });
      assert.calledOnceWithMatch(save, 'Dallara P217 LMP2', 'daytona 2011 road', {
        fuelPerLap: 2.5,
        stopFill: 50,
      });
    });

    it(`should accept clearing both values ${TestTypes.ORCHESTRATION}`, async () => {
      save.resolves({ fuelPerLap: null, stopFill: null });
      const res = await put({ fuelPerLap: null, stopFill: null });
      expect(res.status).to.equal(200);
    });

    const invalid: Array<[string, unknown]> = [
      ['a negative fuel per lap', { fuelPerLap: -1, stopFill: null }],
      ['a zero stop fill', { fuelPerLap: 2, stopFill: 0 }],
      ['a value that is not a number', { fuelPerLap: '2', stopFill: null }],
      ['a missing field', { fuelPerLap: 2 }],
    ];
    invalid.forEach(([what, body]) => {
      it(`should answer 400 for ${what} ${TestTypes.ORCHESTRATION}`, async () => {
        const res = await put(body);
        expect(res.status).to.equal(400);
        assert.notCalled(save);
      });
    });

    it(`should answer 400 for a value above the tank ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await put({ fuelPerLap: 2, stopFill: 80 });
      expect(res.status).to.equal(400);
      expect(res.body).to.deep.include({ message: 'stopFill is more than the tank holds (75 L)' });
      assert.notCalled(save);
    });

    it(`should accept any positive value while the tank is unknown ${TestTypes.ORCHESTRATION}`, async () => {
      save.resolves({ fuelPerLap: 2, stopFill: 80 });
      const res = await put({ fuelPerLap: 2, stopFill: 80 }, appWith(SESSION, null));
      expect(res.status).to.equal(200);
    });

    it(`should answer 409 when no session is running ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await put({ fuelPerLap: 2, stopFill: null }, appWith(null));
      expect(res.status).to.equal(409);
    });

    it(`should answer 503 when the database cannot take the write ${TestTypes.ORCHESTRATION}`, async () => {
      save.rejects(
        new FuelSettingsError(
          'unavailable',
          'Fuel settings could not be saved: the database is unavailable',
        ),
      );
      const res = await put({ fuelPerLap: 2, stopFill: null });
      expect(res.status).to.equal(503);
      expect(res.body).to.deep.include({
        message: 'Fuel settings could not be saved: the database is unavailable',
      });
    });
  });
});

const SESSION_DTO = { carName: 'Dallara P217 LMP2', trackName: 'daytona 2011 road' };
