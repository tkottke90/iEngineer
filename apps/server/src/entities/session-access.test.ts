import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { accessApp, ADMIN, JANE } from '../../test/helpers/session-access.js';
import {
  carList,
  isAdmin,
  sessionAccess,
  viewerOf,
  type SessionAccessDeps,
} from './session-access.js';

describe('session access', () => {
  let carsFor: SinonStub;
  let deps: SessionAccessDeps;

  beforeEach(() => {
    carsFor = stub().resolves([3]);
    deps = { config: accessApp().config as unknown as SessionAccessDeps['config'], carsFor };
  });

  afterEach(() => restore());

  describe('isAdmin', () => {
    it(`should be true for a member of the admin group ${TestTypes.UNIT}`, () => {
      expect(isAdmin(ADMIN, deps.config)).to.equal(true);
    });

    it(`should be false for anyone else ${TestTypes.UNIT}`, () => {
      expect(isAdmin(JANE, deps.config)).to.equal(false);
    });

    it(`should be false for everyone when no admin group is set ${TestTypes.UNIT}`, () => {
      const config = { getSection: () => ({ callbackUrl: 'http://x/api/v1/auth/code' }) } as never;
      expect(isAdmin(ADMIN, config)).to.equal(false);
    });
  });

  describe('viewerOf', () => {
    it(`should list an admin every session ${TestTypes.UNIT}`, () => {
      expect(viewerOf(ADMIN, deps.config)).to.equal('all');
    });

    it(`should list anyone else their own sessions ${TestTypes.UNIT}`, () => {
      expect(viewerOf(JANE, deps.config)).to.deep.equal({ userId: 7 });
    });
  });

  describe('sessionAccess', () => {
    it(`should give an admin every car without reading bindings ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await sessionAccess(ADMIN, '77:0', deps)).to.deep.equal({
        visible: true,
        cars: 'all',
      });
      assert.notCalled(carsFor);
    });

    it(`should give a bound user their cars ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves([3, 5]);
      const access = await sessionAccess(JANE, '77:0', deps);
      expect(access.visible).to.equal(true);
      expect([...(access.cars as Set<number>)]).to.deep.equal([3, 5]);
      assert.calledOnceWithExactly(carsFor, 7, '77:0');
    });

    it(`should let a user bound without a car see the session with no car data ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves([]);
      const access = await sessionAccess(JANE, '77:0', deps);
      expect(access.visible).to.equal(true);
      expect([...(access.cars as Set<number>)]).to.deep.equal([]);
    });

    it(`should hide the session from an unbound user ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      expect((await sessionAccess(JANE, '77:0', deps)).visible).to.equal(false);
    });

    it(`should count live membership before the binding row is written ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      const liveViewOf = stub().resolves({ sessionKey: '77:0', carIdx: 4 });
      const access = await sessionAccess(JANE, '77:0', { ...deps, liveViewOf });
      expect(access.visible).to.equal(true);
      expect([...(access.cars as Set<number>)]).to.deep.equal([4]);
    });

    it(`should not count the user's live session for another session ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      const liveViewOf = stub().resolves({ sessionKey: '77:0', carIdx: 4 });
      const access = await sessionAccess(JANE, '12:0', { ...deps, liveViewOf });
      expect(access.visible).to.equal(false);
    });

    it(`should show a live member whose car is unknown the session without car data ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      const liveViewOf = stub().resolves({ sessionKey: '77:0', carIdx: null });
      const access = await sessionAccess(JANE, '77:0', { ...deps, liveViewOf });
      expect(access.visible).to.equal(true);
      expect([...(access.cars as Set<number>)]).to.deep.equal([]);
    });

    it(`should treat a failed live lookup as no membership ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      const liveViewOf = stub().rejects(new Error('ECONNREFUSED'));
      const access = await sessionAccess(JANE, '77:0', { ...deps, liveViewOf });
      expect(access.visible).to.equal(false);
    });
  });

  describe('carList', () => {
    it(`should pass every car through as all ${TestTypes.UNIT}`, () => {
      expect(carList('all')).to.equal('all');
    });

    it(`should turn a set of cars into a list ${TestTypes.UNIT}`, () => {
      expect(carList(new Set([3, 5]))).to.deep.equal([3, 5]);
    });
  });
});
