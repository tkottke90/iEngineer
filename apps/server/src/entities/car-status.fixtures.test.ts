import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import type { CarStatus } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { parseEntries } from '../utils/stream-entries.utils.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../utils/telemetry-decode.utils.js';
import { CarStatusTracker } from './car-status.js';

// The tracker on the recorded fixtures' CarIdx entries (fixtures/crash-telemetry/README.md): a tow is found from where
// the car arrives, from the arrays alone, as it would be for a teammate or another car.
const DIR = join(import.meta.dirname, '../../../../fixtures/crash-telemetry');

interface Line {
  kind: string;
  fields?: Record<string, string>;
}
interface Anchor {
  kind: string;
  time: number;
  detail: string;
}

const raw = (fields: Record<string, string>) => {
  const [entry] = parseEntries([['1-1', Object.entries(fields).flat()]]);
  return parseRawFrame(entry.payload)!;
};
const anchorsOf = (name: string): Anchor[] =>
  (
    JSON.parse(readFileSync(join(DIR, `${name}.labels.json`), 'utf8')) as {
      anchors: Anchor[];
    }
  ).anchors;

/** The car's status at each session entry, fed as `session-processor.ts` feeds it: the surface and position from the latest live entry. */
function statuses(name: string): { time: number; status: CarStatus }[] {
  const lines = readFileSync(join(DIR, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Line)
    .filter((l) => l.kind === 'live_entry' || l.kind === 'session_entry');
  const t0 = Number(lines[0].fields!._ts);
  const tracker = new CarStatusTracker();
  let live: ReturnType<typeof toLiveFrame> | null = null;
  const out: { time: number; status: CarStatus }[] = [];
  for (const line of lines) {
    const ts = Number(line.fields!._ts);
    if (line.kind === 'live_entry') {
      live = toLiveFrame(raw(line.fields!), ts);
      continue;
    }
    const session = toSessionFrame(raw(line.fields!), ts);
    const surface = live?.carIdxTrackSurface[0];
    if (live === null || surface === undefined) continue;
    out.push({
      time: (ts - t0) / 1000,
      status: tracker.update(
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
      ),
    });
  }
  return out;
}
const at = (series: ReturnType<typeof statuses>, time: number) =>
  series.filter((s) => s.time <= time).at(-1)?.status;

/** Where each tow in a fixture starts and where the car leaves its stall: the first surface change away from 1. */
function towsOf(name: string): { from: number; to: number }[] {
  const anchors = anchorsOf(name);
  return anchors
    .filter((a) => a.kind === 'tow_start')
    .map((tow) => ({
      from: tow.time,
      to: anchors.find(
        (a) => a.kind === 'surface_change' && a.time > tow.time && /\] 1 → /.test(a.detail),
      )!.time,
    }));
}

describe('CarStatusTracker on the recorded fixtures', () => {
  for (const name of ['tow-repair', 'tow-repair-leave-car', 'tow-no-repair', 'lobby-gap']) {
    it(`should call every tow in ${name} from its start until the car leaves the stall ${TestTypes.UNIT}`, () => {
      const series = statuses(name);
      const tows = towsOf(name);
      expect(tows.length).to.be.greaterThan(0);
      for (const { from, to } of tows) {
        expect(at(series, from - 0.3), `before the tow at ${from}`).to.not.equal('towing');
        expect(at(series, from + 0.5), `at the tow at ${from}`).to.equal('towing');
        const held = series.filter((s) => s.time > from + 0.5 && s.time < to - 0.6);
        expect(held.length).to.be.greaterThan(0);
        expect(
          held.every((s) => s.status === 'towing'),
          `towing from ${from} to ${to}`,
        ).to.equal(true);
        expect(at(series, to + 1.5), `after the stall at ${to}`).to.not.equal('towing');
      }
    });
  }

  it(`should call the car out, not towing, when it leaves its stall for the lobby ${TestTypes.UNIT}`, () => {
    // lobby-gap: a 318 s gap in a tow, then the car is out of the world and back on the track.
    expect(at(statuses('lobby-gap'), 353)).to.equal('out');
  });

  for (const name of ['drive-in-repair', 'normal-stop', 'spin']) {
    it(`should never call ${name} a tow ${TestTypes.UNIT}`, () => {
      expect(statuses(name).some((s) => s.status === 'towing')).to.equal(false);
    });
  }
});
