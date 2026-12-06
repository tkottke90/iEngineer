import { describe, it, beforeEach } from 'mocha';
import { expect } from 'chai';
import type { LiveFrame, SessionDriver, SessionEvent, SessionFrame } from '@iracing-engineer/types';
import { CarTracker } from '../../../src/cars/car-tracker.js';
import type { PersistRecord } from '../../../src/persistence/records.js';
import * as raceState from '../../../src/state/race-state.js';

const driver = (car_idx: number, user_id: number, user_name: string): SessionDriver => ({
  car_idx,
  user_id,
  user_name,
  car_number: String(car_idx),
  team_name: 'T',
  car_class_id: 1,
  car_class_short_name: 'GT3',
  car_screen_name: 'GT3',
  is_spectator: false,
  is_pace_car: false,
});

const event = (drivers: SessionDriver[]): SessionEvent => ({
  active: true,
  ts: 1,
  player_car_idx: 0,
  player_user_id: 100,
  drivers,
});

/** Two cars: 0 is the team car (player 100 / mate 101), 1 a rival. */
const frame = (laps: number[], pits: boolean[] = [false, false]): SessionFrame =>
  ({
    carIdxLapCompleted: laps,
    carIdxOnPitRoad: pits,
    carIdxLastLapTime: [90, 95],
    carIdxPosition: [1, 2],
    carIdxClassPosition: [1, 2],
    carIdxF2Time: [0, 4.5],
  }) as unknown as SessionFrame;

const live = (o: Partial<LiveFrame> = {}): LiveFrame =>
  ({
    playerCarIdx: 0,
    isOnTrack: true,
    carIdxLapDistPct: [0.1, 0.5],
    carIdxTrackSurface: [3, 3],
    playerCarMyIncidentCount: 0,
    playerCarTeamIncidentCount: 0,
    ...o,
  }) as LiveFrame;

describe('CarTracker', () => {
  let out: PersistRecord[];
  let t: CarTracker;
  const kinds = (k: string) =>
    out.filter((r) => r.kind === k).map((r: any) => r.record ?? r.sample ?? r) as any[];

  beforeEach(() => {
    raceState.resetRaceState();
    out = [];
    t = new CarTracker({ persist: (r) => out.push(r), sampleIntervalS: 5 });
    t.start('k:0');
    t.onSessionEvent(event([driver(0, 100, 'Player'), driver(1, 200, 'Rival')]));
  });

  it('opens an occupant and a stint for every car on first sight', () => {
    t.onSession(frame([0, 0]), live(), 1000, 1000);
    expect(kinds('occupancy').map((r) => [r.carIdx, r.driverId])).to.deep.equal([
      [0, '100'],
      [1, '200'],
    ]);
    expect(kinds('stint').map((r) => [r.carIdx, r.stintNo])).to.deep.equal([
      [0, 1],
      [1, 1],
    ]);
  });

  it("records rival laps but leaves the player's car to StrategyEngine while the player is in it", () => {
    t.onSession(frame([2, 2]), live(), 1000, 1000);
    t.onSession(frame([3, 3]), live(), 61_000, 61_000);
    expect(kinds('lap').map((r) => r.carIdx)).to.deep.equal([1]);
  });

  it("records the player's car while the player is out of it", () => {
    t.onSession(frame([2, 2]), live(), 1000, 1000);
    // No live frame for 10 s: the player has left the car.
    t.onSession(frame([3, 3]), live(), 1000, 11_000);
    expect(
      kinds('lap')
        .map((r) => r.carIdx)
        .sort(),
    ).to.deep.equal([0, 1]);
    // And IsOnTrack false says the same while frames still arrive.
    t.onSession(frame([4, 4]), live({ isOnTrack: false }), 21_000, 21_000);
    expect(
      kinds('lap')
        .filter((r) => r.lap === 4)
        .map((r) => r.carIdx)
        .sort(),
    ).to.deep.equal([0, 1]);
  });

  it("swaps the team car's driver at the pit exit and splits the stints", () => {
    t.onSession(frame([5, 5]), live(), 1000, 1000);
    t.onSession(frame([6, 5], [true, false]), live(), 2000, 2000); // box
    // The mate takes the car; the YAML catches up while it is still on pit road.
    t.onSessionEvent(event([driver(0, 101, 'Mate'), driver(1, 200, 'Rival')]));
    t.onSession(frame([6, 5], [true, false]), live({ isOnTrack: false }), 2000, 30_000);
    out.length = 0;
    t.onSession(frame([6, 5], [false, false]), live({ isOnTrack: false }), 2000, 60_000); // out
    expect(kinds('occupancy').map((r) => [r.driverId, r.startedAt, r.endedAt])).to.deep.equal([
      ['100', 1000, 60_000],
      ['101', 60_000, null],
    ]);
    expect(kinds('stint')[0]).to.include({ stintNo: 2, driverId: '101', startedAt: 60_000 });
  });

  it('a pit stop without a swap starts a new stint under the same driver', () => {
    t.onSession(frame([5, 5]), live(), 1000, 1000);
    t.onSession(frame([5, 6], [false, true]), live(), 2000, 2000);
    t.onSession(frame([5, 6], [false, false]), live(), 3000, 40_000);
    const stints = kinds('stint').filter((r) => r.carIdx === 1);
    expect(stints.map((r) => [r.stintNo, r.driverId, r.closedReason])).to.deep.equal([
      [1, '200', null],
      [1, '200', 'pit_entry'],
      [2, '200', null],
    ]);
    expect(kinds('occupancy').filter((r) => r.carIdx === 1)).to.have.length(1);
    expect(kinds('pit_stop')[0]).to.include({ carIdx: 1, driverId: '200', serviced: null });
  });

  it('samples every car at the configured interval', () => {
    t.onSession(frame([0, 0]), live(), 1000, 1000);
    expect(kinds('car_sample')).to.have.length(2);
    t.onSession(frame([0, 0]), live(), 3000, 3000);
    expect(kinds('car_sample'), 'not due yet').to.have.length(2);
    t.onSession(frame([0, 0]), live(), 7000, 7000);
    expect(kinds('car_sample')).to.have.length(4);
    expect(kinds('car_sample')[1]).to.include({
      carIdx: 1,
      position: 2,
      gapToLeader: 4.5,
      driverId: '200',
    });
  });

  it('sampling can be turned off', () => {
    t = new CarTracker({ persist: (r) => out.push(r), sampleIntervalS: 0 });
    t.start('k:0');
    t.onSessionEvent(event([driver(0, 100, 'P')]));
    t.onSession(frame([0, 0]), live(), 1000, 1000);
    expect(kinds('car_sample')).to.have.length(0);
  });

  it('attributes incidents and closes everything at the end', () => {
    t.onSession(frame([0, 0]), live(), 1000, 1000);
    t.onLive(live({ playerCarMyIncidentCount: 0, playerCarTeamIncidentCount: 0 }), 1000);
    t.onLive(live({ playerCarMyIncidentCount: 2, playerCarTeamIncidentCount: 2 }), 2000);
    expect(kinds('incident')[0]).to.include({
      driverId: '100',
      delta: 2,
      source: 'driver',
      carIdx: 0,
    });
    out.length = 0;
    t.end(9000);
    expect(kinds('stint').every((r) => r.closedReason === 'session_end')).to.equal(true);
    expect(kinds('occupancy').every((r) => r.endedAt === 9000)).to.equal(true);
  });

  it('puts driver and stint on the race state', () => {
    raceState.updateCarState(1, { carIdx: 1 } as never);
    t.onSession(frame([0, 0]), live(), 1000, 1000);
    expect(raceState.getSnapshot().field[1]).to.include({ driverId: '200', stintNo: 1 });
  });
});
