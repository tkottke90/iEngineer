import { expect } from 'chai';
import {
  assert,
  createStubInstance,
  restore,
  stub,
  useFakeTimers,
  type SinonStub,
  type SinonStubbedInstance,
} from 'sinon';
import type { CarState, LiveFrame, SessionFrame } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CarAnalysis, type EmitEvent } from './car-analysis.js';
import { RaceState } from './race-state.js';
import { RaceEventPublisher } from './race-event-publisher.js';
import type { PersistRecord } from '../types/persist-records.js';

const NOW = Date.UTC(2026, 11, 17, 18, 0, 0);

const live = (p: Partial<LiveFrame>) =>
  ({
    speed: 60,
    gear: 3,
    brake: 0.5,
    throttle: 0.2,
    latAccel: 1,
    longAccel: -2,
    ...p,
  }) as LiveFrame;
const session = (p: Partial<SessionFrame>) => p as SessionFrame;
const field = { carIdx: 4, position: 2 } as CarState;

describe('CarAnalysis', () => {
  let events: SinonStubbedInstance<RaceEventPublisher>;
  let persist: SinonStub;
  let analysis: CarAnalysis;

  beforeEach(() => {
    events = createStubInstance(RaceEventPublisher);
    events.publish.resolves();
    persist = stub();
    analysis = new CarAnalysis({
      race: new RaceState(),
      events,
      logger: { warn: stub() } as unknown as NamespacedLogger,
      persist,
      carIdx: 4,
      driverId: () => '1000',
      notify: stub(),
    });
  });

  afterEach(() => restore());

  /** Fuel laps at 2.8 L a lap from `start`, with `lapsRemaining` left in the race. */
  function fuelLaps(start: number, lapsRemaining: number): void {
    let f = start;
    for (let i = 0; i < 5; i++) {
      analysis.fuelModel.onLapCompletion(f, f - 2.8, 90, false, false);
      f -= 2.8;
    }
    analysis.fuelModel.setSessionContext({ lapsRemaining, timeRemaining: null });
  }

  function tyreLaps(n: number): void {
    for (let i = 0; i < n; i++) analysis.tireModel.onLapCompletion(90 + i * 0.05, false, false);
  }

  describe('#pitWindowOpen', () => {
    it(`should be closed when the car is short of fuel ${TestTypes.UNIT}`, () => {
      fuelLaps(10, 20);
      tyreLaps(2);

      expect(analysis.pitWindowOpen()).to.equal(false);
    });

    it(`should be open when the fuel reaches the end and the tyres are older than 5 laps ${TestTypes.UNIT}`, () => {
      fuelLaps(45, Math.floor((45 - 5 * 2.8) / 2.8));
      tyreLaps(7);

      expect(analysis.pitWindowOpen()).to.equal(true);
    });

    it(`should be closed while the fuel deficit is unknown ${TestTypes.UNIT}`, () => {
      tyreLaps(7);

      expect(analysis.pitWindowOpen()).to.equal(false);
    });

    it(`should be closed with fuel to spare on fresh, nominal tyres ${TestTypes.UNIT}`, () => {
      fuelLaps(45, 3);
      tyreLaps(3);

      expect(analysis.pitWindowOpen()).to.equal(false);
    });
  });

  describe('#heroState', () => {
    it(`should add the car data of its session frame and the live frame fresh at it ${TestTypes.UNIT}`, () => {
      analysis.onLive(live({}), NOW - 1_000);
      analysis.onSession(
        session({
          fuelLevel: 30,
          fuelUsePerHour: 40,
          waterTemp: 90,
          oilTemp: 100,
          incidentCount: 4,
          lapDeltaToBestLap: 0.3,
          lapCurrentLapTime: 45,
        }),
        NOW,
      );

      expect(analysis.heroState(field)).to.deep.equal({
        ...field,
        fuelLevel: 30,
        fuelUsePerHour: 40,
        brake: 0.5,
        throttle: 0.2,
        latAccel: 1,
        longAccel: -2,
        speed: 60,
        gear: 3,
        waterTemp: 90,
        oilTemp: 100,
        incidentCount: 4,
        lapDeltaToBest: 0.3,
        lapCurrentTime: 45,
      });
    });

    it(`should leave the live values null when the live frame is more than 2 s older ${TestTypes.UNIT}`, () => {
      analysis.onLive(live({}), NOW - 2_001);
      analysis.onSession(session({ fuelLevel: 30 }), NOW);

      expect(analysis.heroState(field)).to.deep.include({
        fuelLevel: 30,
        speed: null,
        gear: null,
        throttle: null,
      });
    });

    it(`should report every car value null before any frame ${TestTypes.UNIT}`, () => {
      expect(analysis.heroState(field)).to.deep.include({
        position: 2,
        fuelLevel: null,
        speed: null,
        incidentCount: null,
      });
    });
  });

  describe('#evaluateSignals', () => {
    let emit: SinonStub & EmitEvent;

    beforeEach(() => {
      emit = stub().resolves() as SinonStub & EmitEvent;
    });

    it(`should emit hero:pit_window_open once when the window opens ${TestTypes.ORCHESTRATION}`, async () => {
      tyreLaps(6);
      analysis.fuelModel.onLapCompletion(50, 47.5, 90, false, false);
      analysis.fuelModel.setSessionContext({ lapsRemaining: 10, timeRemaining: null });

      const first = await analysis.evaluateSignals(emit, 12);
      const second = await analysis.evaluateSignals(emit, 12);

      expect([first, second]).to.deep.equal([true, true]);
      assert.calledOnceWithExactly(
        emit,
        'hero:pit_window_open',
        12,
        null,
        { lapAge: 6, fuelDeficit: -22.5 },
        4,
      );
    });

    it(`should emit hero:pace_degradation when the tyre signal turns to watch ${TestTypes.ORCHESTRATION}`, async () => {
      analysis.tireModel.onLapCompletion(90, false, false);
      analysis.tireModel.onLapCompletion(90.5, false, false);

      await analysis.evaluateSignals(emit, 3);

      assert.calledOnceWithExactly(
        emit,
        'hero:pace_degradation',
        3,
        null,
        { signal: 'watch', trend: 0.5 },
        4,
      );
    });

    it(`should emit the window again after a new session ${TestTypes.ORCHESTRATION}`, async () => {
      tyreLaps(6);
      analysis.fuelModel.onLapCompletion(50, 47.5, 90, false, false);
      analysis.fuelModel.setSessionContext({ lapsRemaining: 10, timeRemaining: null });
      await analysis.evaluateSignals(emit, 1);

      analysis.startSession('601:1');
      tyreLaps(6);
      analysis.fuelModel.onLapCompletion(50, 47.5, 90, false, false);
      analysis.fuelModel.setSessionContext({ lapsRemaining: 10, timeRemaining: null });
      await analysis.evaluateSignals(emit, 1);

      expect(emit.args.filter(([type]) => type === 'hero:pit_window_open')).to.have.length(2);
    });
  });

  describe('the record merge', () => {
    const carLap = (lap: number) =>
      ({ kind: 'lap', record: { lap, carIdx: 4 } }) as unknown as PersistRecord;
    const carStop = (lap: number) =>
      ({ kind: 'pit_stop', record: { lap, carIdx: 4 } }) as unknown as PersistRecord;

    it(`should pass on a lap the strategy did not write ${TestTypes.UNIT}`, () => {
      expect(analysis.takeCarRecord(carLap(3))).to.equal(false);
    });

    it(`should pass on an occupancy record ${TestTypes.UNIT}`, () => {
      expect(analysis.takeCarRecord({ kind: 'occupancy' } as PersistRecord)).to.equal(false);
    });

    it(`should hold a pit stop and write it once due when the strategy did not record that stop ${TestTypes.ORCHESTRATION}`, () => {
      useFakeTimers({ now: NOW, toFake: ['Date'] });
      expect(analysis.takeCarRecord(carStop(5))).to.equal(true);

      analysis.flushStops(NOW + 499);
      assert.notCalled(persist);
      analysis.flushStops(NOW + 500);

      assert.calledOnceWithExactly(persist, carStop(5));
    });

    it(`should write every held stop at once at the end of the session ${TestTypes.ORCHESTRATION}`, () => {
      analysis.takeCarRecord(carStop(5));

      analysis.flushStops(Infinity);

      assert.calledOnce(persist);
    });
  });

  describe('#setSourceEvent', () => {
    it(`should give the strategy the car's usable tank ${TestTypes.UNIT}`, () => {
      analysis.setSourceEvent({
        active: true,
        fuel_max_ltr: 100,
        max_fuel_pct: 0.9,
        player_car_idx: 4,
      } as never);

      expect(analysis.strategy.snapshot().fuel.tankCapacity).to.equal(90);
    });

    it(`should load the fuel setting for the car and track ${TestTypes.ORCHESTRATION}`, () => {
      const get = stub().returns(null);
      const load = stub().resolves(null);
      analysis = new CarAnalysis({
        race: new RaceState(),
        events,
        logger: { warn: stub() } as unknown as NamespacedLogger,
        fuelSettings: { get, load },
        carIdx: 4,
        driverId: () => null,
        notify: stub(),
      });

      analysis.setSourceEvent({
        active: true,
        player_car_name: 'Dallara P217',
        track_name: 'Daytona',
      } as never);

      assert.calledOnceWithExactly(get, 'Dallara P217', 'Daytona');
      assert.calledOnceWithExactly(load, 'Dallara P217', 'Daytona');
    });
  });
});
