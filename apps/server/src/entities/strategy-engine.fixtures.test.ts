import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { parseEntries } from '../utils/stream-entries.utils.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../utils/telemetry-decode.utils.js';
import { StrategyEngine } from './strategy-engine.js';

// The engine on real telemetry (fixtures/crash-telemetry/README.md): what it holds of the repair time while the driver is
// out of the car, against what the game reported when the driver came back.
const DIR = join(import.meta.dirname, '../../../../fixtures/crash-telemetry');

interface Line {
  kind: string;
  fields?: Record<string, string>;
}
interface Labels {
  anchors: { kind: string; time: number }[];
}

const entriesOf = (name: string): Line[] =>
  readFileSync(join(DIR, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Line)
    .filter((l) => l.kind === 'live_entry' || l.kind === 'session_entry');
const anchors = (name: string, kind: string): number[] =>
  (JSON.parse(readFileSync(join(DIR, `${name}.labels.json`), 'utf8')) as Labels).anchors
    .filter((a) => a.kind === kind)
    .map((a) => a.time);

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

function raw(fields: Record<string, string>) {
  const [entry] = parseEntries([['1-1', Object.entries(fields).flat()]]);
  return parseRawFrame(entry.payload)!;
}

interface Played {
  engine: StrategyEngine;
  /** The engine's held repair, taken just before each session entry was fed, with the entry's own reading. */
  before: {
    time: number;
    held: { leftS: number; optLeftS: number } | null;
    real: Record<string, number | null>;
  }[];
}

/** Feeds a fixture through an engine in order; `strip` takes the Car-scope fields out of the entries in a window (s). */
function play(name: string, strip?: [number, number]): Played {
  const engine = new StrategyEngine({ carIdx: 0, liveGapMs: Number.MAX_SAFE_INTEGER });
  engine.startSession('fixture:0');
  const lines = entriesOf(name);
  const t0 = Number(lines[0].fields!._ts);
  const before: Played['before'] = [];
  for (const line of lines) {
    const ts = Number(line.fields!._ts);
    const time = (ts - t0) / 1000;
    const fields = { ...line.fields! };
    const out = strip !== undefined && time >= strip[0] && time < strip[1];
    if (out) {
      for (const f of CAR_SCOPE) delete fields[f];
      fields.IsOnTrack = 'false';
    }
    if (line.kind === 'session_entry') {
      const frame = toSessionFrame(raw(fields), ts);
      const held = engine.heldRepair(ts);
      before.push({
        time,
        held: held && { leftS: held.leftS, optLeftS: held.optLeftS },
        real: { repair: frame.pitRepairLeft, optional: frame.pitOptRepairLeft },
      });
      engine.onSession(frame, ts);
    } else engine.onLive(toLiveFrame(raw(fields), ts), ts);
  }
  return { engine, before };
}

/** The first session entry at or after `time` that carries the repair time, with what the engine held just before it. */
const firstAfter = (played: Played, time: number) =>
  played.before.find((b) => b.time >= time && b.real.repair !== null)!;

describe('StrategyEngine on the recorded fixtures', () => {
  it(`should estimate what the game reported when the driver came back mid-repair ${TestTypes.UNIT}`, () => {
    // repair-leave-car: 5 s out of the car in the middle of a repair.
    const [out] = anchors('repair-leave-car', 'out_of_car');
    const [back] = anchors('repair-leave-car', 'in_car');
    const played = play('repair-leave-car');
    const returned = firstAfter(played, back - 0.1);
    expect(returned.held, 'held while the driver was out').to.not.equal(null);
    expect(returned.held!.leftS).to.be.closeTo(returned.real.repair!, 0.5);
    expect(out).to.be.lessThan(back);
  });

  it(`should hold nothing for a repair it never saw: a tow wait out of the car ${TestTypes.UNIT}`, () => {
    // tow-repair-leave-car: the driver is out of the car at the tow's start, before the repair time exists.
    const [back] = anchors('tow-repair-leave-car', 'in_car');
    const played = play('tow-repair-leave-car');
    const returned = played.before.find((b) => b.time >= back)!;
    expect(returned.held).to.equal(null);
  });

  it(`should count the required repair down across a long absence ${TestTypes.UNIT}`, () => {
    // tow-repair with the Car-scope fields taken out for 400 s of its 750 s repair, as when a teammate takes the car.
    const [repairStart] = anchors('tow-repair', 'repair_start');
    const window: [number, number] = [repairStart + 60, repairStart + 460];
    const returned = firstAfter(play('tow-repair', window), window[1]);
    expect(returned.held, 'held after 400 s out').to.not.equal(null);
    expect(returned.held!.leftS).to.be.closeTo(returned.real.repair!, 1);
    expect(returned.held!.optLeftS).to.be.closeTo(returned.real.optional!, 1);
  });

  it(`should count the optional repair down after the required one, across the end of the repair ${TestTypes.UNIT}`, () => {
    const [repairEnd] = anchors('tow-repair', 'repair_end');
    const window: [number, number] = [repairEnd - 20, repairEnd + 25];
    const returned = firstAfter(play('tow-repair', window), window[1]);
    expect(returned.real.repair).to.equal(0);
    expect(returned.real.optional!).to.be.greaterThan(5);
    expect(returned.held!.leftS).to.equal(0);
    expect(returned.held!.optLeftS).to.be.closeTo(returned.real.optional!, 1);
  });

  it(`should hold nothing over a stretch with no entries when no repair was seen ${TestTypes.UNIT}`, () => {
    const played = play('lobby-gap');
    expect(played.before.every((b) => b.held === null)).to.equal(true);
  });

  it(`should drop what it held when the car leaves pit road, with the driver out of the car ${TestTypes.UNIT}`, () => {
    const [exit] = anchors('tow-repair', 'pit_road_out');
    const played = play('tow-repair', [exit - 20, exit + 8]);
    const during = played.before.filter((b) => b.time > exit - 20 && b.time < exit);
    expect(
      during.some((b) => b.held !== null),
      'held until the car left',
    ).to.equal(true);
    // The first entries with the driver back: nothing held, though they have not been read yet.
    const after = played.before.filter((b) => b.time > exit + 8);
    expect(after.length).to.be.greaterThan(0);
    expect(after.every((b) => b.held === null)).to.equal(true);
  });
});
