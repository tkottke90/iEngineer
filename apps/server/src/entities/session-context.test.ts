import { expect } from 'chai';
import { assert, createStubInstance, match, restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type {
  ConnectionEvent,
  LiveFrame,
  SessionEvent,
  SessionFrame,
  SessionState,
} from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CheckpointStore } from './checkpoint-store.js';
import { RaceEventPublisher } from './race-event-publisher.js';
import { CLIENT_STALE_MS, SessionContext } from './session-context.js';
import type { EntryRole } from './analysis-pipeline.js';

const NOW = 10_000;
const event = (over: Partial<SessionEvent> = {}): SessionEvent => ({
  active: true,
  ts: 1_000,
  client_id: 'jane',
  track_name: 'limerock',
  player_car_name: 'Mazda MX-5',
  player_car_idx: 4,
  player_user_id: 1000,
  session_type: 'Race',
  wall_clock_time: '12:00',
  sub_session_id: 4242,
  ...over,
});
const inactive = { active: false, ts: 2_000 } as SessionEvent;
const live = (over: Partial<LiveFrame> = {}) =>
  ({ playerCarIdx: 4, isOnTrack: true, sessionNum: 0, ...over }) as LiveFrame;
const sessionFrame = { fuelLevel: 20 } as SessionFrame;
const disconnected: ConnectionEvent = { status: 'Disconnected', ts: 3 } as ConnectionEvent;

describe('SessionContext', () => {
  let logger: { warn: SinonStub; info: SinonStub };
  let context: SessionContext;
  let onLive: SinonStub;
  let onSession: SinonStub;
  let onSessionEvent: SinonStub;
  let onCarEvent: SinonStub;
  let onConnection: SinonStub;
  let end: SinonStub;

  beforeEach(() => {
    logger = { warn: stub(), info: stub() };
    const events = createStubInstance(RaceEventPublisher);
    const checkpoints = createStubInstance(CheckpointStore);
    context = new SessionContext({
      base: '4242',
      events,
      checkpoints,
      logger: logger as unknown as NamespacedLogger,
      now: () => NOW,
    });
    onLive = stub(context.pipeline, 'onLive').resolves();
    onSession = stub(context.pipeline, 'onSession').resolves();
    onSessionEvent = stub(context.pipeline, 'onSessionEvent').resolves();
    onCarEvent = stub(context.pipeline, 'onCarEvent');
    onConnection = stub(context.pipeline, 'onConnection').resolves();
    end = stub(context.pipeline, 'end');
  });

  afterEach(() => restore());

  /** The role the context gave a client's last live frame. */
  const roleOf = (clientId: string): EntryRole =>
    onLive.args
      .filter(([, , role]) => (role as EntryRole).clientId === clientId)
      .pop()![2] as EntryRole;

  /** Jane (car 4, driver 1000) and John (car 7, driver 1100) in one session, Jane first. */
  async function twoCars(): Promise<void> {
    await context.sessionEvent('jane', event(), NOW);
    await context.sessionEvent(
      'john',
      event({ client_id: 'john', player_car_idx: 7, player_user_id: 1100 }),
      NOW,
    );
  }

  describe('the field client', () => {
    it(`should be the first client to send ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();

      expect(context.fieldClient()).to.equal('jane');
    });

    it(`should drive the session's identity with its session event only ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();

      assert.calledOnceWithExactly(onSessionEvent, match({ client_id: 'jane' }));
    });

    it(`should keep the session's store to its own frames ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();

      await context.live('john', live({ playerCarIdx: 7 }), NOW + 10);
      await context.live('jane', live(), NOW + 20);

      expect(context.telemetry.liveReceivedAt).to.equal(NOW + 20);
      expect([roleOf('jane').field, roleOf('john').field]).to.deep.equal([true, false]);
    });

    it(`should give way after ${CLIENT_STALE_MS} ms of silence, replaying the new one's session event ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();
      const changed = stub();
      context.onFieldClientChange(changed);

      await context.live('john', live({ playerCarIdx: 7 }), NOW + CLIENT_STALE_MS);
      expect(context.fieldClient()).to.equal('jane');
      await context.live('john', live({ playerCarIdx: 7 }), NOW + CLIENT_STALE_MS + 1);

      expect(context.fieldClient()).to.equal('john');
      assert.calledOnce(changed);
      expect(onSessionEvent.lastCall.args[0]).to.include({ client_id: 'john' });
      expect(context.playerCar()).to.equal(7);
    });

    it(`should log a failing field-client listener and carry on ${TestTypes.ORCHESTRATION}`, async () => {
      context.onFieldClientChange(() => {
        throw new Error('boom');
      });

      await context.sessionEvent('jane', event(), NOW);

      expect(context.fieldClient()).to.equal('jane');
      assert.calledOnce(logger.warn);
    });

    it(`should come back from a checkpoint ${TestTypes.ORCHESTRATION}`, async () => {
      const restorePipeline = stub(context.pipeline, 'restore').resolves();
      const id = { base: '4242', sessionNum: 0, key: '4242:0', clientId: 'jane', savedAt: 1 };

      await context.restore(id);

      expect(context.fieldClient()).to.equal('jane');
      assert.calledOnceWithExactly(restorePipeline, id);
    });
  });

  describe('every client feeds its own car', () => {
    it(`should route each client's frames to its own car ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();

      await context.live('jane', live(), NOW);
      await context.live('john', live({ playerCarIdx: 7 }), NOW);

      expect([roleOf('jane').carIdx, roleOf('john').carIdx]).to.deep.equal([4, 7]);
    });

    it(`should hand each car its client's session event ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();

      expect(
        onCarEvent.args.map(([carIdx, e]) => [carIdx, (e as SessionEvent).client_id]),
      ).to.deep.equal([
        [4, 'jane'],
        [7, 'john'],
      ]);
    });

    it(`should route a session frame to the car its client feeds ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();

      await context.session('john', sessionFrame, NOW);

      assert.calledOnceWithExactly(
        onSession,
        sessionFrame,
        NOW,
        match({ clientId: 'john', field: false, carIdx: 7 }),
      );
    });

    it(`should feed a shared car from the client whose driver is in it ${TestTypes.ORCHESTRATION}`, async () => {
      await context.sessionEvent('jane', event(), NOW);
      await context.sessionEvent('john', event({ client_id: 'john', player_user_id: 2000 }), NOW);

      await context.live('jane', live({ isOnTrack: false }), NOW + 10);
      await context.live('john', live(), NOW + 10);
      await context.live('jane', live({ isOnTrack: false }), NOW + 20);

      expect([roleOf('jane').carIdx, roleOf('john').carIdx]).to.deep.equal([null, 4]);
    });

    it(`should give the shared car the new feeder's session event ${TestTypes.ORCHESTRATION}`, async () => {
      await context.sessionEvent('jane', event(), NOW);
      await context.sessionEvent('john', event({ client_id: 'john', player_user_id: 2000 }), NOW);
      onCarEvent.resetHistory();

      await context.live('john', live(), NOW + 10);

      assert.calledOnceWithExactly(onCarEvent, 4, match({ client_id: 'john' }));
    });

    it(`should count a team-mate share only for a car with one client ${TestTypes.ORCHESTRATION}`, async () => {
      await context.sessionEvent('jane', event(), NOW);
      await context.live('jane', live(), NOW);
      const alone = roleOf('jane').incidents;
      await context.sessionEvent('john', event({ client_id: 'john', player_user_id: 2000 }), NOW);
      await context.live('jane', live(), NOW + 1);

      expect([alone, roleOf('jane').incidents]).to.deep.equal([
        { playerId: '1000', teamShare: true },
        { playerId: '1000', teamShare: false },
      ]);
    });

    it(`should count any client's entry as the session's latest ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();

      await context.live('john', live({ playerCarIdx: 7 }), NOW + 60_000);

      expect(context.lastEntryAt).to.equal(NOW + 60_000);
    });
  });

  describe('clients leaving', () => {
    it(`should let a client leave without ending the session while others remain ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();
      onSessionEvent.resetHistory();

      await context.sessionEvent('john', inactive, NOW);

      assert.notCalled(onSessionEvent);
      expect(context.clients()).to.deep.equal(['jane']);
    });

    it(`should end the session with the last client's inactive event ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();
      await context.sessionEvent('john', inactive, NOW);
      onSessionEvent.resetHistory();

      await context.sessionEvent('jane', inactive, NOW);

      assert.calledOnceWithExactly(onSessionEvent, inactive);
      expect(context.telemetry.sessionInfo).to.equal(null);
    });

    it(`should hand the field to the next client to send when the field client leaves ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();
      await context.sessionEvent('jane', inactive, NOW);
      onSessionEvent.resetHistory();

      await context.live('john', live({ playerCarIdx: 7 }), NOW + 1);

      expect(context.fieldClient()).to.equal('john');
      assert.calledOnceWithExactly(onSessionEvent, match({ client_id: 'john' }));
    });

    it(`should end the session with the last client's disconnect ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();
      await context.connectionEvent('john', disconnected, NOW);
      assert.notCalled(onConnection);

      await context.connectionEvent('jane', disconnected, NOW);

      assert.calledOnceWithExactly(onConnection, disconnected);
    });

    it(`should end the session when its last client moves to another session ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();
      await context.leave('john');
      assert.notCalled(end);

      await context.leave('jane');

      assert.calledOnce(end);
    });

    it(`should ignore a client's frames after it left until its next session event ${TestTypes.ORCHESTRATION}`, async () => {
      await twoCars();
      await context.sessionEvent('john', inactive, NOW);

      await context.live('john', live({ playerCarIdx: 7 }), NOW + 1);
      expect(onLive.args.some(([, , role]) => (role as EntryRole).clientId === 'john')).to.equal(
        false,
      );
      await context.sessionEvent('john', event({ client_id: 'john', player_car_idx: 7 }), NOW + 2);
      await context.live('john', live({ playerCarIdx: 7 }), NOW + 3);

      expect(roleOf('john').carIdx).to.equal(7);
    });
  });

  describe('#carTelemetry', () => {
    it(`should be null for a car without analysis ${TestTypes.UNIT}`, () => {
      expect(context.carTelemetry(7)).to.equal(null);
    });

    it(`should give an analysed car its feeding client's frames and session event ${TestTypes.ORCHESTRATION}`, () => {
      const frames = {
        live: null,
        liveReceivedAt: 5,
        session: sessionFrame,
        sessionReceivedAt: 6,
        sessionInfo: event({ player_car_idx: 7 }),
      };
      stub(context.pipeline, 'analysisOf').returns({ frames: () => frames } as never);

      expect(context.carTelemetry(7)).to.include({
        session: sessionFrame,
        sessionReceivedAt: 6,
        sessionInfo: frames.sessionInfo,
      });
    });

    it(`should name the car the player in the session's info until its own client's event arrives ${TestTypes.ORCHESTRATION}`, async () => {
      await context.sessionEvent('jane', event(), NOW);
      const frames = {
        live: null,
        liveReceivedAt: null,
        session: null,
        sessionReceivedAt: null,
        sessionInfo: null,
      };
      stub(context.pipeline, 'analysisOf').returns({ frames: () => frames } as never);

      expect(context.carTelemetry(7)?.sessionInfo).to.include({
        player_car_idx: 7,
        track_name: 'limerock',
      });
    });
  });

  describe('#playerCar', () => {
    it(`should be the field client's car ${TestTypes.UNIT}`, async () => {
      await twoCars();

      expect(context.playerCar()).to.equal(4);
    });
  });

  describe('#close', () => {
    it(`should dispose of the pipeline and forget the listeners ${TestTypes.ORCHESTRATION}`, async () => {
      const dispose = stub(context.pipeline, 'dispose');
      const changed = stub();
      context.onFieldClientChange(changed);

      context.close();
      await context.sessionEvent('jane', event(), NOW);

      assert.calledOnce(dispose);
      assert.notCalled(changed);
    });
  });

  it(`takes the weather from the field client's live frames and keeps it through a gap ${TestTypes.UNIT}`, async () => {
    context.race.setSession({ weather: null } as SessionState);
    const weather = { airTemp: 23.5, relativeHumidity: 0.55, windVel: 2.1, skies: 1 };

    await context.live('jane', live(weather), NOW);
    await context.live('john', live({ ...weather, airTemp: 40 }), NOW);
    await context.live('jane', live(), NOW);

    expect(context.race.getSnapshot().session?.weather).to.deep.equal({
      tempCelsius: 23.5,
      humidity: 0.55,
      windSpeedMs: 2.1,
      skies: 'Partly cloudy',
    });
  });
});
