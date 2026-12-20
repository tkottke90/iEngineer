import { expect } from 'chai';
import { restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { LinkedSchedule } from '../../dao/schedules.dao.js';
import { ScheduleOffPlan } from './off-plan-watcher.js';

const linked = (over: Partial<LinkedSchedule> = {}): LinkedSchedule => ({
  id: 4,
  ownerId: 1,
  status: 'live',
  linkState: 'linked',
  sessionBase: '9001',
  carIdx: 7,
  startsAt: null,
  durationMin: 240,
  memberIds: [1, 2],
  ...over,
});

const plan = (state: 'on' | 'off', running = false, states: string[] = []) => ({
  plan: { state, running: running ? { costS: 60, ofThreshold: 0.1 } : null },
  slots: states.map((st, i) => ({ slotNo: i + 1, state: st })),
});

describe('ScheduleOffPlan', () => {
  let clock: SinonFakeTimers;
  let forecastFor: SinonStub;
  let setPlanState: SinonStub;
  let setLockedThrough: SinonStub;
  let schedules: Map<number, LinkedSchedule>;
  let warn: SinonStub;
  let watcher: ScheduleOffPlan;

  /** Lets the evaluations the timers or calls started settle. */
  const settle = () => clock.tickAsync(0);

  beforeEach(() => {
    clock = useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'Date'] });
    forecastFor = stub().resolves(plan('on'));
    setPlanState = stub().resolves(null);
    setLockedThrough = stub().resolves(false);
    schedules = new Map([[4, linked()]]);
    warn = stub();
    watcher = new ScheduleOffPlan({
      forecast: { forecastFor },
      schedules: { setPlanState, setLockedThrough },
      links: { get: (id) => schedules.get(id), live: () => [...schedules.values()] },
      logger: { warn } as never,
    });
  });

  afterEach(() => {
    watcher.stop();
    clock.restore();
    restore();
  });

  it(`should store a transition and tell the listeners once ${TestTypes.ORCHESTRATION}`, async () => {
    const at = new Date();
    forecastFor.resolves(plan('off', true));
    setPlanState.resolves({ from: 'on', to: 'off', at });
    const heard = stub();
    watcher.onTransition(heard);
    await watcher.evaluate(4);
    expect(forecastFor.firstCall.args).to.deep.equal([4, 1]);
    expect(setPlanState.firstCall.args).to.deep.equal([4, 'off']);
    expect(heard.calledOnceWith({ id: 4, from: 'on', to: 'off', at })).to.equal(true);
  });

  it(`should lock through the highest slot that has started, and tell only on a change ${TestTypes.ORCHESTRATION}`, async () => {
    forecastFor.resolves(plan('on', false, ['done', 'dropped', 'done', 'running', 'ahead']));
    const told = stub();
    watcher.onLocked(told);
    await watcher.evaluate(4);
    expect(setLockedThrough.calledOnceWith(4, 4)).to.equal(true);
    expect(told.called).to.equal(false);
    setLockedThrough.resolves(true);
    await watcher.evaluate(4);
    expect(told.calledOnceWith(4)).to.equal(true);
  });

  it(`should tell no one when the state stands ${TestTypes.ORCHESTRATION}`, async () => {
    const heard = stub();
    watcher.onTransition(heard);
    await watcher.evaluate(4);
    expect(setPlanState.calledOnceWith(4, 'on')).to.equal(true);
    expect(heard.called).to.equal(false);
  });

  it(`should skip a schedule that is not Live and linked ${TestTypes.ORCHESTRATION}`, async () => {
    schedules.set(4, linked({ status: 'final' }));
    await watcher.evaluate(4);
    await watcher.evaluate(5);
    expect(forecastFor.called).to.equal(false);
  });

  it(`should re-evaluate every 15 s only while an incident runs ${TestTypes.ORCHESTRATION}`, async () => {
    forecastFor.resolves(plan('on', true));
    watcher.start();
    await settle();
    expect(forecastFor.callCount).to.equal(1);
    await clock.tickAsync(15_000);
    expect(forecastFor.callCount).to.equal(2);
    forecastFor.resolves(plan('on'));
    await clock.tickAsync(15_000);
    await clock.tickAsync(15_000);
    expect(forecastFor.callCount).to.equal(3);
  });

  it(`should queue one more evaluation when asked during one ${TestTypes.ORCHESTRATION}`, async () => {
    let release!: () => void;
    forecastFor.onFirstCall().returns(
      new Promise((resolve) => {
        release = () => resolve(plan('on'));
      }),
    );
    const first = watcher.evaluate(4);
    void watcher.evaluate(4);
    void watcher.evaluate(4);
    release();
    await first;
    expect(forecastFor.callCount).to.equal(2);
  });

  it(`should log a failure and leave the state alone ${TestTypes.ORCHESTRATION}`, async () => {
    forecastFor.rejects(new Error('database down'));
    await watcher.evaluate(4);
    expect(setPlanState.called).to.equal(false);
    expect(warn.calledOnce).to.equal(true);
  });
});
