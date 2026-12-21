import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { LiveFrame, SessionFrame } from '@iracing-engineer/types';
import { TelemetryStore } from '../entities/telemetry-store.js';
import { buildSample, startSampler } from './sampler.utils.js';
import { TestTypes } from '../../test/helpers/test-types.js';

const NOW = 1_700_000_010_000;

function live(over: Partial<LiveFrame> = {}): LiveFrame {
  return {
    ts: NOW - 100,
    clientId: 'c1',
    sessionTime: 120.5,
    sessionNum: 0,
    sessionState: 4,
    sessionFlags: 0,
    playerCarIdx: 3,
    lap: 5,
    lapCompleted: 4,
    lapDistPct: 0.42,
    onPitRoad: false,
    inPitStall: false,
    pitstopActive: false,
    isOnTrack: true,
    playerCarMyIncidentCount: 0,
    playerCarTeamIncidentCount: 0,
    playerCarDriverIncidentCount: 0,
    pitSvFuel: 0,
    speed: 55.1,
    gear: 4,
    rpm: 7200,
    throttle: 0.9,
    brake: 0,
    latAccel: 1,
    longAccel: 0.5,
    camCarIdx: 3,
    camGroupNumber: 1,
    camCameraNumber: 1,
    playerCarTowTime: null,
    carIdxLapDistPct: [],
    carIdxTrackSurface: [],
    ...over,
  };
}

function sessionFrame(fuelLevel: number | null): SessionFrame {
  return { ts: NOW - 200, clientId: 'c1', fuelLevel } as SessionFrame;
}

function store(
  opts: {
    sessionKey?: string | null;
    live?: LiveFrame | null;
    receivedAt?: number | null;
    fuel?: number | null;
  } = {},
) {
  const s = new TelemetryStore();
  s.setSessionKey(opts.sessionKey === undefined ? '9001:0' : opts.sessionKey);
  const frame = opts.live === undefined ? live() : opts.live;
  if (frame) s.setLive(frame, NOW - 100);
  if (opts.receivedAt !== undefined) s.liveReceivedAt = opts.receivedAt;
  if (opts.fuel !== undefined) s.setSessionFrame(sessionFrame(opts.fuel), NOW - 200);
  return s;
}

describe('buildSample', () => {
  it(`should build a sample from the latest live frame and session fuel ${TestTypes.UNIT}`, () => {
    expect(buildSample(store({ fuel: 22.5 }), 3, NOW)).to.deep.equal({
      sessionKey: '9001:0',
      carIdx: 3,
      driverId: null,
      ts: NOW - 100,
      sessionTime: 120.5,
      lap: 5,
      lapDistPct: 0.42,
      speed: 55.1,
      gear: 4,
      rpm: 7200,
      throttle: 0.9,
      brake: 0,
      fuelLevel: 22.5,
      onPitRoad: false,
    });
  });

  it(`should leave the fuel level null when no session frame has arrived ${TestTypes.UNIT}`, () => {
    expect(buildSample(store(), 3, NOW)?.fuelLevel).to.equal(null);
  });

  it(`should leave the fuel level null when the session frame has none ${TestTypes.UNIT}`, () => {
    expect(buildSample(store({ fuel: null }), 3, NOW)?.fuelLevel).to.equal(null);
  });

  it(`should leave the driver null for the caller to fill ${TestTypes.UNIT}`, () => {
    expect(buildSample(store(), 3, NOW)?.driverId).to.equal(null);
  });

  it(`should carry null live values through as null ${TestTypes.UNIT}`, () => {
    const sample = buildSample(
      store({ live: live({ speed: null, gear: null, onPitRoad: null }) }),
      3,
      NOW,
    );

    expect([sample?.speed, sample?.gear, sample?.onPitRoad]).to.deep.equal([null, null, null]);
  });

  it(`should return null when there is no session ${TestTypes.UNIT}`, () => {
    expect(buildSample(store({ sessionKey: null }), 3, NOW)).to.equal(null);
  });

  it(`should return null when no live frame has arrived ${TestTypes.UNIT}`, () => {
    expect(buildSample(store({ live: null }), 3, NOW)).to.equal(null);
  });

  it(`should return null when the live receive time is unknown ${TestTypes.UNIT}`, () => {
    expect(buildSample(store({ receivedAt: null }), 3, NOW)).to.equal(null);
  });

  it(`should return null when the live frame was received more than 2000 ms ago ${TestTypes.UNIT}`, () => {
    expect(buildSample(store({ receivedAt: NOW - 2_001 }), 3, NOW)).to.equal(null);
  });

  it(`should sample a live frame received exactly 2000 ms ago ${TestTypes.UNIT}`, () => {
    expect(buildSample(store({ receivedAt: NOW - 2_000 }), 3, NOW)).to.not.equal(null);
  });

  it(`should judge staleness by the server receive time, not the publisher clock ${TestTypes.UNIT}`, () => {
    expect(
      buildSample(store({ live: live({ ts: NOW - 60_000 }), receivedAt: NOW - 10 }), 3, NOW)?.ts,
    ).to.equal(NOW - 60_000);
  });
});

describe('startSampler', () => {
  let clock: SinonFakeTimers;
  let telemetry: TelemetryStore;
  let sink: SinonStub;

  /** Keep the live frame fresh relative to the fake clock. */
  const receiveLive = (frame: LiveFrame) => telemetry.setLive(frame, Date.now());

  beforeEach(() => {
    clock = useFakeTimers({ now: NOW });
    telemetry = new TelemetryStore();
    telemetry.setSessionKey('9001:0');
    sink = stub();
  });

  afterEach(() => {
    clock.restore();
    restore();
  });

  it(`should not sample before the first interval has elapsed ${TestTypes.UNIT}`, () => {
    receiveLive(live());
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    clock.tick(999);

    assert.notCalled(sink);
  });

  it(`should sample once per interval at the given rate ${TestTypes.UNIT}`, () => {
    receiveLive(live());
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    clock.tick(1_000);

    assert.calledOnce(sink);
  });

  it(`should hand the sink the sample built from the store ${TestTypes.UNIT}`, () => {
    receiveLive(live({ ts: 42 }));
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    clock.tick(1_000);

    expect(sink.firstCall.args[0]).to.include({ sessionKey: '9001:0', ts: 42, driverId: null });
  });

  it(`should not sample the same live frame twice ${TestTypes.UNIT}`, () => {
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    clock.tick(500);
    receiveLive(live({ ts: 42 }));
    clock.tick(1_000);
    receiveLive(live({ ts: 42 }));
    clock.tick(1_000);

    assert.calledOnce(sink);
  });

  it(`should sample again when a new live frame arrives ${TestTypes.UNIT}`, () => {
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    receiveLive(live({ ts: 1 }));
    clock.tick(1_000);
    receiveLive(live({ ts: 2 }));
    clock.tick(1_000);

    expect(sink.getCalls().map((c) => c.args[0].ts)).to.deep.equal([1, 2]);
  });

  it(`should not sample while there is no session ${TestTypes.UNIT}`, () => {
    telemetry.setSessionKey(null);
    receiveLive(live());
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    clock.tick(3_000);

    assert.notCalled(sink);
  });

  it(`should stop sampling once the live frame goes stale ${TestTypes.UNIT}`, () => {
    receiveLive(live({ ts: 1 }));
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    clock.tick(1_000);
    telemetry.setLive(live({ ts: 2 }), Date.now() - 2_500);
    clock.tick(1_000);

    assert.calledOnce(sink);
  });

  it(`should sample at 50 ms when the rate asks for a faster interval ${TestTypes.UNIT}`, () => {
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 100);

    receiveLive(live({ ts: 1 }));
    clock.tick(49);
    const before = sink.callCount;
    clock.tick(1);

    expect([before, sink.callCount]).to.deep.equal([0, 1]);
  });

  it(`should round the interval to whole milliseconds ${TestTypes.UNIT}`, () => {
    startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 3);

    receiveLive(live({ ts: 1 }));
    clock.tick(332);
    const before = sink.callCount;
    clock.tick(1);

    expect([before, sink.callCount]).to.deep.equal([0, 1]);
  });

  it(`should stop sampling when the returned function is called ${TestTypes.UNIT}`, () => {
    receiveLive(live());
    const stop = startSampler(() => [{ telemetry, carIdx: 3, driverId: () => null }], sink, 1);

    stop();
    clock.tick(5_000);

    assert.notCalled(sink);
  });

  it(`should sample every live session, each with its own driver ${TestTypes.UNIT}`, () => {
    const other = new TelemetryStore();
    other.setSessionKey('9002:0');
    receiveLive(live({ ts: 1, playerCarIdx: 3 }));
    other.setLive(live({ ts: 1, playerCarIdx: 5 }), Date.now());
    startSampler(
      () => [
        { telemetry, carIdx: 3, driverId: () => 'jane' },
        { telemetry: other, carIdx: 5, driverId: () => 'john' },
      ],
      sink,
      1,
    );

    clock.tick(1_000);

    expect(sink.args.map(([s]) => [s.sessionKey, s.driverId])).to.deep.equal([
      ['9001:0', 'jane'],
      ['9002:0', 'john'],
    ]);
  });

  it(`should keep each session's last sampled frame apart ${TestTypes.UNIT}`, () => {
    const other = new TelemetryStore();
    other.setSessionKey('9002:0');
    receiveLive(live({ ts: 42 }));
    other.setLive(live({ ts: 42 }), Date.now());
    startSampler(
      () => [
        { telemetry, carIdx: 3, driverId: () => null },
        { telemetry: other, carIdx: 3, driverId: () => null },
      ],
      sink,
      1,
    );

    clock.tick(1_000);

    assert.calledTwice(sink);
  });

  it(`should sample two cars of a session in the same second, each once per frame ${TestTypes.UNIT}`, () => {
    const other = new TelemetryStore();
    other.setSessionKey('9001:0');
    startSampler(
      () => [
        { telemetry, carIdx: 3, driverId: () => 'jane' },
        { telemetry: other, carIdx: 5, driverId: () => 'john' },
      ],
      sink,
      1,
    );

    receiveLive(live({ ts: 42 }));
    other.setLive(live({ ts: 42, playerCarIdx: 5 }), Date.now());
    clock.tick(1_000);
    clock.tick(1_000);

    expect(sink.getCalls().map((c) => [c.args[0].carIdx, c.args[0].driverId])).to.deep.equal([
      [3, 'jane'],
      [5, 'john'],
    ]);
  });
});
