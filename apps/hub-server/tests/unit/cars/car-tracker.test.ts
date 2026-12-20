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

  it("records every car's laps, the player's included, with iRacing's own timing", () => {
    t.onSession(frame([2, 2]), live(), 1000, 1000);
    t.onSession(frame([3, 3]), live(), 61_000, 61_000);
    expect(kinds('lap').map((r) => [r.carIdx, r.lap, r.lapTime, r.driverId])).to.deep.equal([
      [0, 3, 90, '100'],
      [1, 3, 95, '200'],
    ]);
  });

  it("attributes the player's car to the team-mate once the player has left it", () => {
    t.onSession(frame([2, 2]), live(), 1000, 1000);
    t.onSessionEvent(event([driver(0, 101, 'Mate'), driver(1, 200, 'Rival')]));
    // Live frames have stopped for 10 s: the player is out, so the YAML decides.
    t.onSession(frame([3, 3]), live(), 1000, 11_000);
    expect(t.playerInCar()).to.equal(false);
    expect(t.occupantId(0)).to.equal('101');
    // Back in the car: the player's own id wins while the YAML still lags.
    t.onSession(frame([4, 4]), live(), 21_000, 21_000);
    expect(t.playerInCar()).to.equal(true);
    expect(t.occupantId(0)).to.equal('100');
    // IsOnTrack false says the player is out even while frames arrive.
    t.onSession(frame([5, 5]), live({ isOnTrack: false }), 22_000, 22_000);
    expect(t.playerInCar()).to.equal(false);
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
  describe('session_car', () => {
    it("writes each car's class once and again only when it changes", () => {
      expect(
        kinds('session_car').map((r) => [r.carIdx, r.carClassId, r.carClassName]),
      ).to.deep.equal([
        [0, 1, 'GT3'],
        [1, 1, 'GT3'],
      ]);
      t.onSessionEvent(event([driver(0, 100, 'Player'), driver(1, 200, 'Rival')]));
      expect(kinds('session_car')).to.have.length(2);
      const moved = { ...driver(1, 200, 'Rival'), car_class_id: 2, car_class_short_name: 'GTP' };
      t.onSessionEvent(event([driver(0, 100, 'Player'), moved]));
      expect(
        kinds('session_car')
          .map((r) => [r.carIdx, r.carClassName])
          .pop(),
      ).to.deep.equal([1, 'GTP']);
    });

    it('skips spectators and the pace car', () => {
      out.length = 0;
      t = new CarTracker({ persist: (r) => out.push(r), sampleIntervalS: 5 });
      t.start('k:1');
      const spectator = { ...driver(5, 500, 'Watcher'), is_spectator: true };
      const pace = { ...driver(6, 600, 'Pace'), is_pace_car: true };
      t.onSessionEvent(event([driver(0, 100, 'Player'), spectator, pace]));
      expect(kinds('session_car').map((r) => r.carIdx)).to.deep.equal([0]);
    });
  });
});

describe('CarTracker recovery', () => {
  const one = new Map([
    [
      1,
      {
        occupant: { id: '200', name: 'Rival', startedAt: 500, midStint: false },
        exit: null,
        stint: { stintNo: 3, driverId: '200', startedAt: 600, startLap: 9 },
        lastStintNo: 3,
        onPit: false,
      },
    ],
  ]);
  const mk = () => {
    const out: PersistRecord[] = [];
    const t = new CarTracker({ persist: (r) => out.push(r), sampleIntervalS: 0 });
    t.start('k:0');
    t.onSessionEvent(event([driver(0, 100, 'P'), driver(1, 200, 'Rival')]));
    t.restore(one);
    return { t, out, kinds: (k: string) => out.filter((r) => r.kind === k) as any[] };
  };

  it('resumes the open stint and occupant, writing nothing new', () => {
    const { t, kinds } = mk();
    t.onSession(frame([12, 12]), live(), 1000, 1000);
    expect(kinds('stint').filter((r) => r.carIdx === 1)).to.have.length(0);
    expect(kinds('occupancy').filter((r) => r.carIdx === 1)).to.have.length(0);
    expect(t.occupantId(1)).to.equal('200');
    // The next pit entry closes stint 3, not a fresh stint 1.
    t.onSession(frame([12, 13], [false, true]), live(), 2000, 2000);
    expect(kinds('stint').find((r) => r.carIdx === 1)).to.include({
      stintNo: 3,
      closedReason: 'pit_entry',
    });
  });

  it('closes a stint whose pit entry was missed and opens the next after the exit', () => {
    const { t, kinds } = mk();
    t.onSession(frame([12, 12]), live(), 1000, 1000); // reconciles car 0 only
    const fresh = mk();
    fresh.t.onSession(frame([12, 12], [false, true]), live(), 1000, 1000);
    expect(fresh.kinds('stint').find((r) => r.carIdx === 1)).to.include({
      stintNo: 3,
      closedReason: 'closed_on_recovery',
    });
    // Back on track: the next stint is numbered after the recovered one.
    fresh.t.onSession(frame([12, 12], [false, false]), live(), 2000, 2000);
    expect(
      fresh
        .kinds('stint')
        .filter((r) => r.carIdx === 1)
        .pop(),
    ).to.include({
      stintNo: 4,
      endedAt: null,
    });
    void kinds;
  });

  it('snapshots what a restore needs', () => {
    const { t } = mk();
    t.onSession(frame([12, 12]), live(), 1000, 1000);
    const cp = t.checkpoint();
    expect(cp.get(1)).to.deep.include({ lastStintNo: 3, onPit: false });
    expect(cp.get(1)!.stint).to.include({ stintNo: 3 });
    expect(t.takeDirty()).to.equal(true);
    expect(t.takeDirty()).to.equal(false);
  });
});

describe('CarTracker seeding a session that comes back', () => {
  let out: PersistRecord[];
  let t: CarTracker;
  const stints = () =>
    out.filter((r) => r.kind === 'stint').map((r: any) => [r.carIdx, r.stintNo]) as number[][];

  beforeEach(() => {
    raceState.resetRaceState();
    out = [];
    t = new CarTracker({ persist: (r) => out.push(r), sampleIntervalS: 0 });
    t.onSessionEvent(event([driver(0, 100, 'Player'), driver(1, 200, 'Rival')]));
  });

  it('waits for the recorded stints, then numbers on from them', () => {
    t.start('k:0', { seeding: true });
    t.onSession(frame([5, 5]), live(), 1000, 1000);
    expect(out.filter((r) => r.kind === 'stint')).to.deep.equal([]);
    t.seed(
      'k:0',
      new Map([
        [0, 4],
        [1, 6],
      ]),
    );
    t.onSession(frame([5, 5]), live(), 2000, 2000);
    expect(stints()).to.deep.equal([
      [0, 5],
      [1, 7],
    ]);
  });
});
