import type { CarState, HeroState, LapRecord, RaceState, StrategySnapshot } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { PitPlan } from './pit-plan';
import { pitLossKey } from './pit-plan.utils';

function car(over: Partial<CarState>): CarState {
  return {
    carIdx: 0, carNumber: '0', driverName: 'D', carClassId: 1, classPosition: 1, position: 1, gapToLeader: 0,
    lapDistPct: 0.5, lastLapTime: 100, bestLapTime: 99, estimatedLapTime: 101, onPitRoad: false, status: 'racing',
    ...over,
  } as CarState;
}

const HERO = car({ carIdx: 7, carNumber: '7', classPosition: 3, gapToLeader: 20, lapDistPct: 0.5 });
const RACE = {
  session: { trackName: 'Road Atlanta' },
  field: Object.fromEntries(
    [
      HERO,
      car({ carIdx: 1, carNumber: '1', classPosition: 1, gapToLeader: 0, lapDistPct: 0.6 }),
      car({ carIdx: 2, carNumber: '2', classPosition: 2, gapToLeader: 10, lapDistPct: 0.55 }),
      car({ carIdx: 9, carNumber: '9', driverName: 'Ali', classPosition: 4, gapToLeader: 40, lapDistPct: 0.018 }),
      car({ carIdx: 31, carNumber: '31', driverName: 'Kato', carClassId: 2, lapDistPct: 0.994 }),
    ].map((c) => [c.carIdx, c]),
  ),
  hero: HERO as HeroState,
} as unknown as RaceState;

const lap = (n: number, lapTime: number, exclusions: LapRecord['exclusions'] = []) => ({ lap: n, lapTime, exclusions }) as LapRecord;

function strategy(laps: LapRecord[] = [lap(18, 125, ['in_lap']), lap(19, 125, ['out_lap'])]): StrategySnapshot {
  return {
    laps,
    lapStats: { average: 100 },
    fuel: { lapsOfFuel: 18.2 },
    pit: {
      recommendation: { suggestedAdd: 28.4, canFinishWithoutStop: false, marginLaps: -10.6, needsAdditionalStops: false, missing: [] },
      service: { pitSvFuel: 20, fuelFill: true, fastRepair: false, tiresRequested: { lf: true, rf: true, lr: true, rr: true } },
      lastStop: { lap: 18, durationS: 54.2, fuelAdded: 62 },
    },
  } as unknown as StrategySnapshot;
}

describe('PitPlan', () => {
  const host = document.createElement('div');
  document.body.append(host);

  afterEach(() => {
    act(() => render(null, host));
    localStorage.clear();
  });

  const mount = (race: RaceState | null, s: StrategySnapshot | null) =>
    act(() => render(<PitPlan race={signal(race)} strategy={signal(s)} />, host));
  const text = () => host.textContent ?? '';
  const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;

  it('shows pit in and fuel to add, the finish line, the menu check and the last stop', () => {
    mount(RACE, strategy());
    expect([...host.querySelectorAll('.ht-readout')].slice(0, 2).map((el) => el.textContent)).toEqual(['18', '28.4']);
    expect(text()).toContain("Can't finish without a stop");
    expect(text()).toContain('Menu: 20.0 L · 4 tyres · 8.4 L short');
    expect(text()).toContain('Lap 18 · 54.2 s on pit road · +62.0 L');
  });

  it('shows where we would rejoin with the measured loss, and keeps the measurement', () => {
    mount(RACE, strategy());
    // Loss 50 s: P3 → behind P4 (40 s) as well, and half a lap back on track.
    expect(text()).toContain('P4');
    expect(text()).toContain('#9 Ali');
    expect(text()).toContain('Loss 50.0 s · measured lap 18');
    expect(JSON.parse(localStorage.getItem(pitLossKey('Road Atlanta'))!)).toMatchObject({ measured: 50, measuredLap: 18 });
  });

  it('asks for the pit loss when nothing is measured or set', () => {
    mount(RACE, strategy([]));
    expect(text()).toContain("Set the pit loss to see where you'd rejoin.");
    expect(host.querySelector('input[aria-label="Pit loss in seconds"]')).not.toBeNull();
  });

  it('takes a pit loss set by hand, and goes back to the measurement', () => {
    mount(RACE, strategy());
    act(() => button('edit').click());
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Pit loss in seconds"]')!;
    act(() => {
      input.value = '42';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => host.querySelector('form')!.requestSubmit());

    expect(text()).toContain('Loss 42.0 s · set by hand');
    expect(JSON.parse(localStorage.getItem(pitLossKey('Road Atlanta'))!)).toMatchObject({ manual: 42 });

    act(() => button('edit').click());
    act(() => button('Use measured').click());
    expect(text()).toContain('Loss 50.0 s · measured lap 18');
  });

  it('says there is no plan without strategy data', () => {
    mount(RACE, null);
    expect(text()).toContain("No pit plan without our car's fuel data.");
  });

  it('says there is no car to plan for without a player car', () => {
    mount({ ...RACE, hero: null } as RaceState, strategy());
    expect(text()).toContain('No car to plan for.');
  });
});
