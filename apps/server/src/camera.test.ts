import type { Application } from 'express';
import { assert, restore, stub } from 'sinon';
import { TestTypes } from '../test/helpers/test-types.js';
import { setupCamera } from './camera.js';

describe('setupCamera', () => {
  afterEach(() => {
    restore();
  });

  it(`should push the dashboard when a camera command finishes ${TestTypes.ORCHESTRATION}`, async () => {
    const notify = stub();
    const logger = { info: stub(), warn: stub(), error: stub(), debug: stub() };
    const app = {
      redis: { command: {}, duplicate: stub().returns({}) },
      logger: { createChildLogger: stub().returns(logger) },
      sessions: { oldest: () => null },
      dashboard: { notify, stop: stub() },
    } as unknown as Application;

    const camera = setupCamera(app);
    // A request for a client of the car that is not connected finishes and reports a change.
    Object.assign(app.redis.command, { scan: stub().resolves(['0', []]), mget: stub().resolves([]) });
    await camera.switchCamera({ carNumber: '7', group: 1, targetClientId: 'c1' }, ['c1'], null);

    assert.calledOnceWithExactly(notify, 'camera');
  });
});
