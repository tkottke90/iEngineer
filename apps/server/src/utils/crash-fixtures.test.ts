import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { parseEntries } from './stream-entries.utils.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from './telemetry-decode.utils.js';

// Real telemetry from the staged crash, tow and repair runs (fixtures/crash-telemetry/README.md). These
// tests check the data decodes as the app reads it, not what the app does with it.
const DIR = join(import.meta.dirname, '../../../../fixtures/crash-telemetry');

interface Line {
  kind: string;
  fields?: Record<string, string>;
}
interface Labels {
  anchors: { kind: string; time: number }[];
  gaps: { from: number; to: number }[];
}

const names = readdirSync(DIR)
  .filter((f) => f.endsWith('.jsonl'))
  .map((f) => f.replace(/\.jsonl$/, ''));
const lines = (name: string): Line[] =>
  readFileSync(join(DIR, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Line);
const labels = (name: string): Labels =>
  JSON.parse(readFileSync(join(DIR, `${name}.labels.json`), 'utf8')) as Labels;

/** The entry as the server reads it off the stream. */
function raw(fields: Record<string, string>) {
  const [entry] = parseEntries([['1-1', Object.entries(fields).flat()]]);
  return parseRawFrame(entry.payload)!;
}
const live = (name: string) => lines(name).filter((l) => l.kind === 'live_entry');
const session = (name: string) => lines(name).filter((l) => l.kind === 'session_entry');

describe('crash fixtures', () => {
  it(`should have fixtures to test ${TestTypes.UNIT}`, () => {
    expect(names).to.include.members(['tow-repair', 'drive-in-repair', 'lobby-gap']);
  });

  for (const name of names) {
    describe(name, () => {
      it(`should decode every entry ${TestTypes.UNIT}`, () => {
        for (const l of live(name)) {
          const frame = toLiveFrame(raw(l.fields!), 0);
          expect(frame.ts, 'live _ts').to.be.a('number');
          expect(frame.carIdxTrackSurface.length, 'surface array').to.be.greaterThan(0);
        }
        for (const l of session(name)) {
          const frame = toSessionFrame(raw(l.fields!), 0);
          expect(frame.ts, 'session _ts').to.be.a('number');
          expect(frame.carIdxOnPitRoad.length, 'pit road array').to.be.greaterThan(0);
        }
      });

      it(`should decode what the driver being out of the car did not send as null, not 0 ${TestTypes.UNIT}`, () => {
        for (const l of live(name).filter((x) => !('Speed' in x.fields!))) {
          const frame = toLiveFrame(raw(l.fields!), 0);
          expect(frame.speed, 'speed').to.equal(null);
          expect(frame.inPitStall, 'in the stall').to.equal(null);
          expect(frame.onPitRoad, 'on pit road').to.equal(null);
          expect(frame.playerCarTowTime, 'tow time is Client scope: still sent').to.not.equal(null);
        }
        for (const l of session(name).filter((x) => !('PitRepairLeft' in x.fields!))) {
          const frame = toSessionFrame(raw(l.fields!), 0);
          expect(frame.pitRepairLeft, 'repair left').to.equal(null);
          expect(frame.pitOptRepairLeft, 'optional repair left').to.equal(null);
        }
      });
    });
  }

  it(`should show a driver out of the car in the fixtures that say so ${TestTypes.UNIT}`, () => {
    for (const name of ['tow-repair-leave-car', 'repair-leave-car', 'lobby-gap']) {
      expect(
        live(name).filter((l) => !('Speed' in l.fields!)).length,
        `${name}: entries without the Car-scope fields`,
      ).to.be.greaterThan(0);
      expect(labels(name).anchors.map((a) => a.kind)).to.include('out_of_car');
    }
    expect(labels('tow-repair').anchors.map((a) => a.kind)).to.not.include('out_of_car');
  });

  it(`should have the tow time rise where the labels say the tow began ${TestTypes.UNIT}`, () => {
    for (const name of ['tow-repair', 'tow-repair-leave-car', 'tow-no-repair']) {
      const entries = live(name);
      const t0 = Number(entries[0].fields!._ts);
      const first = entries.find(
        (l) => (toLiveFrame(raw(l.fields!), 0).playerCarTowTime ?? 0) > 0,
      )!;
      const at = (Number(first.fields!._ts) - t0) / 1000;
      const label = labels(name).anchors.find((a) => a.kind === 'tow_start')!.time;
      expect(at, `${name}: first tow time above 0`).to.be.closeTo(label, 0.5);
    }
  });

  it(`should keep the stretch with no entries in lobby-gap ${TestTypes.UNIT}`, () => {
    const times = [...live('lobby-gap'), ...session('lobby-gap')]
      .map((l) => Number(l.fields!._ts))
      .sort((a, b) => a - b);
    const widest = Math.max(...times.slice(1).map((t, i) => t - times[i]));
    expect(widest / 1000).to.be.greaterThan(300);
  });
});
