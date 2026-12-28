import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import {
  actualsOf,
  type ActualsInput,
  type ActualsStopInput,
  type ActualsTowInput,
  type PitStopRecord,
} from '@iracing-engineer/types';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { parseEntries } from '../../utils/stream-entries.utils.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../../utils/telemetry-decode.utils.js';
import { CarStatusTracker } from '../car-status.js';
import { StrategyEngine } from '../strategy-engine.js';

// The schedule's actuals on real telemetry (fixtures/crash-telemetry/README.md): the stops the engine records and the
// tows the tracker finds, through `actualsOf`, as the actuals service builds its input.
const DIR = join(import.meta.dirname, '../../../../../fixtures/crash-telemetry');
const THRESHOLD_S = 30;

interface Line {
  kind: string;
  fields?: Record<string, string>;
}

const raw = (fields: Record<string, string>) => {
  const [entry] = parseEntries([['1-1', Object.entries(fields).flat()]]);
  return parseRawFrame(entry.payload)!;
};
const iso = (ms: number) => new Date(ms).toISOString();

/** What the client stops sending while its driver is out of the car (the Car-scope fields the engine reads). */
const CAR_SCOPE = [
  'PitRepairLeft',
  'PitOptRepairLeft',
  'PitSvFlags',
  'OnPitRoad',
  'PlayerCarInPitStall',
  'PitstopActive',
  'Speed',
  'FuelLevel',
];

/** `driverOut`: the whole run as a car nobody's app is driving, so no repair time is ever reported. */
function actualsFrom(name: string, driverOut = false, threshold = THRESHOLD_S) {
  const lines = readFileSync(join(DIR, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Line)
    .filter((l) => l.kind === 'live_entry' || l.kind === 'session_entry');
  const recorded: PitStopRecord[] = [];
  const engine = new StrategyEngine(
    { carIdx: 0, liveGapMs: Number.MAX_SAFE_INTEGER },
    { onPitStop: (s) => recorded.push(s) },
  );
  engine.startSession('fixture:0');
  const tracker = new CarStatusTracker();
  const tows: ActualsTowInput[] = [];
  let live: ReturnType<typeof toLiveFrame> | null = null;
  let last = 0;
  for (const line of lines) {
    const fields = { ...line.fields! };
    if (driverOut) for (const f of CAR_SCOPE) delete fields[f];
    const ts = Number(fields._ts);
    last = ts;
    if (line.kind === 'live_entry') {
      live = toLiveFrame(raw(fields), ts);
      engine.onLive(live, ts);
      continue;
    }
    const session = toSessionFrame(raw(fields), ts);
    engine.onSession(session, ts);
    const surface = live?.carIdxTrackSurface[0];
    if (live === null || surface === undefined) continue;
    const status = tracker.update(
      0,
      {
        lapDistPct: live.carIdxLapDistPct[0] ?? 0,
        trackSurface: surface,
        onPitRoad: session.carIdxOnPitRoad[0] ?? false,
        lastLapTime: 125,
        bestLapTime: 124,
        estimatedLapTime: 125,
      },
      { trackLengthMeters: 5760, phase: 'Racing', sessionType: 'Race' },
      ts,
    );
    const open = tows.find((t) => t.endedAt === null);
    if (status === 'towing' && !open)
      tows.push({ startedAt: iso(ts), endedAt: null, confirmed: false });
    else if (status !== 'towing' && open) open.endedAt = iso(ts);
  }
  const stops: ActualsStopInput[] = recorded.map((s) => ({
    lap: s.lap,
    enteredAt: iso(s.enteredAt),
    exitedAt: iso(s.exitedAt),
    durationS: s.durationS,
    repairLeftS: s.repairLeftAtEntry,
    optRepairLeftS: s.optRepairLeftAtEntry,
  }));
  const input: ActualsInput = {
    sessionKey: 'fixture:0',
    stints: [],
    occupancy: [],
    stops,
    tows,
    samples: [],
    lapsByDriver: [],
    repairThresholdS: threshold,
    members: {},
    live: null,
    now: iso(last),
  };
  return actualsOf(input);
}

describe('actualsOf on the recorded fixtures', () => {
  it(`should call a tow with no repair a tow stop, not a repair ${TestTypes.UNIT}`, () => {
    const { stops, incidents } = actualsFrom('tow-no-repair');
    expect(stops.map((s) => [s.kind, s.repair])).to.deep.equal([['tow', null]]);
    expect(stops[0].durationS).to.be.greaterThan(THRESHOLD_S);
    expect(incidents).to.have.length(1);
    expect(incidents[0].tow).to.not.equal(null);
    expect(incidents[0].repair).to.equal(null);
  });

  it(`should call a tow with a repair a confirmed repair ${TestTypes.UNIT}`, () => {
    const { stops, incidents } = actualsFrom('tow-repair');
    expect(stops.map((s) => [s.kind, s.repair?.certainty])).to.deep.equal([
      ['repair', 'confirmed'],
    ]);
    expect(incidents[0].repair).to.not.equal(null);
  });

  it(`should keep a long stop in a tow a probable repair when no repair time was reported ${TestTypes.UNIT}`, () => {
    // tow-repair as another car's tow: nobody's app reports its repair time, so it could be a tow or a repair.
    const { stops } = actualsFrom('tow-repair', true);
    expect(stops.map((s) => [s.kind, s.repair?.certainty])).to.deep.equal([['repair', 'probable']]);
  });
});
