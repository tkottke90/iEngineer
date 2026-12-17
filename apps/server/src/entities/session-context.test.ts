import { expect } from 'chai';
import { assert, createStubInstance, restore, stub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { LiveFrame, SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CheckpointStore } from './checkpoint-store.js';
import { RaceEventPublisher } from './race-event-publisher.js';
import { CLIENT_STALE_MS, SessionContext } from './session-context.js';

const NOW = 10_000;
const event = (over: Partial<SessionEvent> = {}): SessionEvent => ({
  active: true,
  ts: 1_000,
  client_id: 'rig-1',
  track_name: 'limerock',
  player_car_name: 'Mazda MX-5',
  player_car_idx: 4,
  session_type: 'Race',
  wall_clock_time: '12:00',
  sub_session_id: 4242,
  ...over,
});

describe('SessionContext', () => {
  let logger: { warn: NamespacedLogger['warn']; info: NamespacedLogger['info'] };
  let context: SessionContext;

  beforeEach(() => {
    logger = { warn: stub(), info: stub() } as never;
    const events = createStubInstance(RaceEventPublisher);
    events.publish.resolves();
    events.writeRaceState.resolves();
    const checkpoints = createStubInstance(CheckpointStore);
    checkpoints.saveIdentity.resolves();
    context = new SessionContext({
      base: '4242',
      events,
      checkpoints,
      logger: logger as unknown as NamespacedLogger,
      now: () => NOW,
    });
  });

  afterEach(() => restore());

  describe('#accept', () => {
    it(`should let the first client drive the session ${TestTypes.UNIT}`, () => {
      expect(context.accept('rig-1', NOW)).to.equal(true);
      expect(context.drivingClient()).to.equal('rig-1');
    });

    it(`should keep accepting the driving client ${TestTypes.UNIT}`, () => {
      context.accept('rig-1', NOW);
      expect(context.accept('rig-1', NOW + 100)).to.equal(true);
    });

    it(`should refuse another client while the driving one is fresh ${TestTypes.UNIT}`, () => {
      context.accept('rig-1', NOW);
      expect(context.accept('rig-2', NOW + 1_000)).to.equal(false);
      expect(context.drivingClient()).to.equal('rig-1');
    });

    it(`should keep the driving client when another sends exactly CLIENT_STALE_MS later ${TestTypes.UNIT}`, () => {
      context.accept('rig-1', NOW);
      expect(context.accept('rig-2', NOW + CLIENT_STALE_MS)).to.equal(false);
    });

    it(`should hand over to another client once the driving one is silent too long ${TestTypes.UNIT}`, () => {
      context.accept('rig-1', NOW);
      expect(context.accept('rig-2', NOW + CLIENT_STALE_MS + 1)).to.equal(true);
      expect(context.drivingClient()).to.equal('rig-2');
    });

    it(`should not refresh the driving client when a refused client sends ${TestTypes.UNIT}`, () => {
      context.accept('rig-1', NOW);
      context.accept('rig-2', NOW + 4_000);
      expect(context.accept('rig-2', NOW + CLIENT_STALE_MS + 1)).to.equal(true);
    });
  });

  describe('#onAcceptedChange', () => {
    it(`should tell the listener when the first client starts driving ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      context.onAcceptedChange(listener);

      context.accept('rig-1', NOW);

      assert.calledOnce(listener);
    });

    it(`should not tell the listener again while the same client drives ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      context.onAcceptedChange(listener);

      context.accept('rig-1', NOW);
      context.accept('rig-1', NOW + 10);

      assert.calledOnce(listener);
    });

    it(`should tell the listener when another client takes over ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      context.accept('rig-1', NOW);
      context.onAcceptedChange(listener);

      context.accept('rig-2', NOW + CLIENT_STALE_MS + 1);

      assert.calledOnce(listener);
    });

    it(`should stop telling a removed listener ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      context.onAcceptedChange(listener)();

      context.accept('rig-1', NOW);

      assert.notCalled(listener);
    });

    it(`should keep accepting and log when a listener throws ${TestTypes.ORCHESTRATION}`, () => {
      context.onAcceptedChange(() => {
        throw new Error('boom');
      });

      expect(context.accept('rig-1', NOW)).to.equal(true);
      assert.calledOnce(logger.warn as never);
    });
  });

  describe('feeding the session', () => {
    it(`should put a live frame in the store before the analysis runs ${TestTypes.ORCHESTRATION}`, async () => {
      const onLive = stub(context.pipeline, 'onLive').callsFake(async () => {
        expect(context.telemetry.liveReceivedAt).to.equal(NOW);
      });
      const frame = { ts: 1 } as LiveFrame;

      await context.live(frame, NOW);

      assert.calledOnceWithExactly(onLive, frame);
      expect(context.lastEntryAt).to.equal(NOW);
    });

    it(`should keep an active event as the session info and mark iRacing connected ${TestTypes.ORCHESTRATION}`, async () => {
      stub(context.pipeline, 'onSessionEvent').resolves();
      const e = event();

      await context.sessionEvent(e, NOW);

      expect(context.telemetry).to.include({ sessionInfo: e, iracingConnected: true });
    });

    it(`should clear the session info on an inactive event ${TestTypes.ORCHESTRATION}`, async () => {
      stub(context.pipeline, 'onSessionEvent').resolves();
      await context.sessionEvent(event(), NOW);

      await context.sessionEvent(event({ active: false }), NOW + 1);

      expect(context.telemetry.sessionInfo).to.equal(null);
    });

    it(`should clear the session info when iRacing disconnects ${TestTypes.ORCHESTRATION}`, async () => {
      stub(context.pipeline, 'onSessionEvent').resolves();
      stub(context.pipeline, 'onConnection').resolves();
      await context.sessionEvent(event(), NOW);

      await context.connectionEvent({ status: 'Disconnected', ts: 9, client_id: 'rig-1' }, NOW + 1);

      expect(context.telemetry).to.include({ sessionInfo: null, iracingConnected: false, connectionChangedAt: 9 });
    });
  });

  describe('#playerCar', () => {
    it(`should be the driving client's player car ${TestTypes.UNIT}`, async () => {
      stub(context.pipeline, 'onSessionEvent').resolves();
      await context.sessionEvent(event({ player_car_idx: 4 }), NOW);

      expect(context.playerCar()).to.equal(4);
    });

    it(`should be null before any session info ${TestTypes.UNIT}`, () => {
      expect(context.playerCar()).to.equal(null);
    });
  });

  describe('#restore and #end', () => {
    const identity = { base: '4242', sessionNum: 1, key: '4242:1', clientId: 'rig-1', savedAt: NOW };

    it(`should carry on the checkpointed session with its driving client ${TestTypes.ORCHESTRATION}`, async () => {
      const restore = stub(context.pipeline, 'restore').resolves();

      await context.restore(identity);

      assert.calledOnceWithExactly(restore, identity);
      expect(context.drivingClient()).to.equal('rig-1');
    });

    it(`should end the session through the analysis ${TestTypes.ORCHESTRATION}`, () => {
      const end = stub(context.pipeline, 'end');

      context.end();

      assert.calledOnce(end);
    });
  });

  describe('#close', () => {
    it(`should dispose of the analysis ${TestTypes.ORCHESTRATION}`, () => {
      const dispose = stub(context.pipeline, 'dispose');

      context.close();

      assert.calledOnce(dispose);
    });
  });
});
