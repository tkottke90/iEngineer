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
      telemetry: { sessionInfo: null },
      dashboard: { notify, stop: stub() },
    } as unknown as Application;

    const camera = setupCamera(app);
    // An invalid request finishes without touching Redis, and every finished command reports a change.
    await camera.switchCamera({});

    assert.calledOnceWithExactly(notify, 'camera');
  });
});
