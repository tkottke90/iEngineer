import { expect } from 'chai';
import { assert, restore, spy, useFakeTimers, type SinonFakeTimers, type SinonSpy } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createChangeNotifier } from './change-notifier.js';
import type { ChangeReason } from './analysis-pipeline.js';

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0);

describe('createChangeNotifier', () => {
  let clock: SinonFakeTimers;
  let fire: SinonSpy;
  let notifier: ReturnType<typeof createChangeNotifier>;

  beforeEach(() => {
    clock = useFakeTimers({ now: NOW });
    fire = spy();
  });

  afterEach(() => {
    notifier?.stop();
    restore();
    clock.restore();
  });

  describe('telemetry reasons (live, session)', () => {
    // Ported from the hub's 'dashboard notifier' test (tests/unit/dashboard/dashboard.test.ts).
    it(`should coalesce a burst of live changes into one push after minIntervalMs ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { minIntervalMs: 50, heartbeatMs: 10_000 });
      notifier.notify('lap'); // sets the last push to now

      for (let i = 0; i < 20; i++) notifier.notify('live');
      clock.tick(49);
      expect(fire.callCount).to.equal(1);

      clock.tick(1);
      expect(fire.callCount).to.equal(2);
    });

    it(`should coalesce live and session changes into the same push ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { minIntervalMs: 200, heartbeatMs: 10_000 });
      notifier.notify('lap');

      notifier.notify('live');
      notifier.notify('session');
      notifier.notify('live');
      clock.tick(200);

      expect(fire.callCount).to.equal(2);
    });

    it(`should not push synchronously when a live change arrives ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { heartbeatMs: 10_000 });

      notifier.notify('live');

      assert.notCalled(fire);
    });

    it(`should push on the next tick when the last push is older than minIntervalMs ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { minIntervalMs: 200, heartbeatMs: 10_000 });
      notifier.notify('lap');
      clock.tick(500);

      notifier.notify('session');
      clock.tick(0);

      expect(fire.callCount).to.equal(2);
    });

    it(`should wait only the rest of minIntervalMs when the last push was recent ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { minIntervalMs: 200, heartbeatMs: 10_000 });
      notifier.notify('lap');
      clock.tick(50);

      notifier.notify('live');
      clock.tick(149);
      expect(fire.callCount).to.equal(1);

      clock.tick(1);
      expect(fire.callCount).to.equal(2);
    });

    it(`should default minIntervalMs to 200 ms when no options are given ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire);
      notifier.notify('lap');

      notifier.notify('live');
      clock.tick(199);
      expect(fire.callCount).to.equal(1);

      clock.tick(1);
      expect(fire.callCount).to.equal(2);
    });
  });

  describe('boundary reasons', () => {
    const boundaries: ChangeReason[] = ['session_event', 'connection', 'lap', 'pit_stop', 'camera'];

    boundaries.forEach((reason) => {
      it(`should push immediately when the reason is ${reason} ${TestTypes.UNIT}`, () => {
        notifier = createChangeNotifier(fire, { heartbeatMs: 10_000 });

        notifier.notify(reason);

        assert.calledOnce(fire);
      });
    });

    it(`should push every boundary change even when they arrive within minIntervalMs ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { minIntervalMs: 200, heartbeatMs: 10_000 });

      notifier.notify('lap');
      notifier.notify('pit_stop');

      expect(fire.callCount).to.equal(2);
    });

    it(`should cancel the pending telemetry push when a boundary change pushes ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { minIntervalMs: 200, heartbeatMs: 10_000 });
      notifier.notify('lap');
      notifier.notify('live');

      notifier.notify('connection');
      clock.tick(200);

      expect(fire.callCount).to.equal(2);
    });
  });

  describe('heartbeat', () => {
    it(`should push every heartbeatMs when nothing changes ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { heartbeatMs: 1000 });

      clock.tick(1000);
      expect(fire.callCount).to.equal(1);

      clock.tick(1000);
      expect(fire.callCount).to.equal(2);
    });

    it(`should default heartbeatMs to 1000 ms when no options are given ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire);

      clock.tick(999);
      assert.notCalled(fire);

      clock.tick(1);
      assert.calledOnce(fire);
    });

    it(`should skip a heartbeat when a push happened within the last heartbeatMs ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { heartbeatMs: 1000 });
      clock.tick(500);
      notifier.notify('lap');

      clock.tick(500);
      expect(fire.callCount).to.equal(1);

      clock.tick(1000);
      expect(fire.callCount).to.equal(2);
    });
  });

  describe('#stop', () => {
    it(`should stop the heartbeat ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { heartbeatMs: 1000 });

      notifier.stop();
      clock.tick(5000);

      assert.notCalled(fire);
    });

    it(`should cancel a pending telemetry push ${TestTypes.UNIT}`, () => {
      notifier = createChangeNotifier(fire, { minIntervalMs: 200, heartbeatMs: 10_000 });
      notifier.notify('lap');
      notifier.notify('live');

      notifier.stop();
      clock.tick(500);

      expect(fire.callCount).to.equal(1);
    });
  });
});
