import { expect } from 'chai';
import { restore, stub } from 'sinon';
import type { Application } from 'express';
import { TestTypes } from '../test/helpers/test-types.js';
import { followCar } from './triggers.js';

describe('followCar', () => {
  const app = (
    view: { sessionKey: string; carIdx: number } | null,
    clients: string[] = ['cam'],
  ) => {
    const race = {
      session: { flags: 4, sessionPhase: 'Racing' },
      field: { 2: { onPitRoad: true, trackSurface: 1, status: 'pit' } },
      hero: null,
    };
    const context = {
      key: 's1',
      race: { getSnapshot: () => race, analysedCar: () => null },
      telemetry: { session: { precipitation: 0, declaredWet: false }, sessionInfo: {} },
      carTelemetry: () => ({ session: { pitRepairLeft: 42 } }),
    };
    return {
      config: { getSection: () => ({ adminGroup: 'admins' }) },
      liveViewers: { viewFor: stub().resolves(view) },
      sessionMembership: {
        clientsIn: () => clients,
        whereIs: () => ({ base: '100', carIdx: 2 }),
      },
      sessions: { byBase: () => context, get: () => context },
      camera: { getPresences: () => [{ clientId: 'cam', inCar: true }] },
    } as unknown as Application;
  };
  const jane = { id: 7, groups: [] };

  afterEach(() => restore());

  it(`should follow the only computer in the user's car ${TestTypes.UNIT}`, async () => {
    const followed = await followCar(app({ sessionKey: 's1', carIdx: 2 }), jane, null);
    expect(followed).to.include({ base: '100', carIdx: 2, inCar: true });
    expect(followed!.observation).to.include({ repairSeconds: 42, flags: 4, phase: 'Racing' });
  });

  it(`should need a choice when several computers are in the car ${TestTypes.UNIT}`, async () => {
    const view = { sessionKey: 's1', carIdx: 2 };
    expect(await followCar(app(view, ['a', 'cam']), jane, null)).to.equal(null);
  });

  it(`should not follow a chosen computer in another car, except for an admin ${TestTypes.UNIT}`, async () => {
    const view = { sessionKey: 's1', carIdx: 5 };
    expect(await followCar(app(view), jane, 'cam')).to.equal(null);
    expect(await followCar(app(view), { id: 1, groups: ['admins'] }, 'cam')).to.not.equal(null);
  });
});
