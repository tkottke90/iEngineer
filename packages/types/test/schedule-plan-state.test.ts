import { expect } from 'chai';
import type { ActualIncident } from '../src/schedule-actuals.js';
import type { ForecastSlot } from '../src/schedule-forecast.js';
import { planStateOf, type PlanStateInput } from '../src/schedule-plan-state.js';

// The mockups' race: 24 h of 55 min stints from 14:00, so 26 stints and a last slot of 10 min (the slack).
const T0 = Date.UTC(2027, 0, 23, 14, 0);
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const SETTINGS = { startsAt: at(0), durationMin: 1440, stintMin: 55, offPlanMin: 10 };

const slot = (slotNo: number, state: ForecastSlot['state'], diffMin: number): ForecastSlot => {
  const plannedStart = (slotNo - 1) * 55;
  return {
    slotNo,
    state,
    driverId: null,
    spotterId: null,
    plannedStart: at(plannedStart),
    start: at(plannedStart + diffMin),
    end: at(plannedStart + diffMin + 55),
    diffMin,
  };
};

const incident = (costMin: number, over: Partial<ActualIncident> = {}): ActualIncident => ({
  startedAt: at(60),
  endedAt: at(60 + costMin),
  costS: costMin * 60,
  trigger: 'contact',
  stint: null,
  tow: null,
  repair: null,
  expectedBackAt: null,
  ...over,
});
const running = (costMin: number) => incident(costMin, { endedAt: null });

const input = (over: Partial<PlanStateInput> = {}): PlanStateInput => ({
  incidents: [],
  slots: [slot(2, 'running', 0), slot(3, 'ahead', 0)],
  settings: SETTINGS,
  workingMs: 120_000,
  ...over,
});

describe('planStateOf', () => {
  it('stays on plan while a running incident costs less than the threshold (A6c)', () => {
    const plan = planStateOf(input({ incidents: [running(4)], slots: [slot(3, 'ahead', 4)] }));
    expect(plan).to.include({ state: 'on', driftMin: 4, thresholdMin: 10 });
    expect(plan.running).to.deep.equal({ costS: 240, ofThreshold: 0.4 });
  });

  it('goes off plan as soon as the running cost passes the threshold (A6d)', () => {
    const plan = planStateOf(input({ incidents: [running(11)], slots: [slot(3, 'ahead', 9)] }));
    expect(plan.state).to.equal('off');
  });

  it('goes off plan when the forecast drifts past the threshold, early or late (A6)', () => {
    expect(planStateOf(input({ slots: [slot(3, 'ahead', 12)] })).state).to.equal('off');
    expect(planStateOf(input({ slots: [slot(3, 'ahead', -12)] })).state).to.equal('off');
  });

  it('comes back only when no incident runs and the drift is within the threshold (A6e)', () => {
    const ended = incident(18);
    expect(
      planStateOf(input({ incidents: [ended], slots: [slot(3, 'ahead', 18)] })).state,
    ).to.equal('off');
    expect(planStateOf(input({ incidents: [ended], slots: [slot(3, 'ahead', 2)] })).state).to.equal(
      'on',
    );
  });

  it('uses up the slack before an incident costs laps, across incidents in order (A7, A9)', () => {
    const plan = planStateOf(input({ incidents: [incident(6), incident(32)] }));
    expect(plan.slackMin).to.equal(10);
    // 6 min all slack; then 4 min of slack and 28 min at 2:00 a lap.
    expect(plan.incidents.map((i) => [i.slackUsedMin, i.lapsLost])).to.deep.equal([
      [6, 0],
      [4, 14],
    ]);
  });

  it("measures the running last slot's end against its planned end", () => {
    // Slot 27 is the last (10 min, planned 23:50–24:00); forecast to end 15 min late.
    const last: ForecastSlot = {
      ...slot(27, 'running', 0),
      start: at(1430),
      end: at(1455),
    };
    expect(planStateOf(input({ slots: [last] })).driftMin).to.equal(15);
  });

  it("measures drift against the plan's own slots once it is re-timed", () => {
    // Re-timed so slot 3 starts at 2:00 instead of 1:50: a forecast 2:00 start is on time.
    const slotPlan = [
      { n: 1, startMin: 0, endMin: 55 },
      { n: 2, startMin: 55, endMin: 120 },
      { n: 3, startMin: 120, endMin: 175 },
    ];
    const ahead: ForecastSlot = { ...slot(3, 'ahead', 10), diffMin: 10 };
    // planStateOf reads the drift the forecast worked out, so the forecast's planned start is what matters.
    expect(
      planStateOf(input({ slots: [ahead], settings: { ...SETTINGS, slotPlan } })).driftMin,
    ).to.equal(10);
    const last: ForecastSlot = { ...slot(3, 'running', 0), start: at(120), end: at(180) };
    expect(
      planStateOf(input({ slots: [last], settings: { ...SETTINGS, durationMin: 175, slotPlan } }))
        .driftMin,
    ).to.equal(5);
  });

  it('has no slack when the stints fill the race, and loses no laps without a lap time', () => {
    const plan = planStateOf(
      input({
        incidents: [incident(30)],
        settings: { ...SETTINGS, durationMin: 1430 },
        workingMs: null,
      }),
    );
    expect(plan.slackMin).to.equal(0);
    expect(plan.incidents[0]).to.include({ slackUsedMin: 0, lapsLost: 0 });
  });
});
