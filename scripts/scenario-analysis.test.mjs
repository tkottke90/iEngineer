import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analyse,
  buildSamples,
  carSeries,
  countdownRuns,
  decodeField,
  estimateTrackLengthM,
  ibtCountdowns,
  readRecording,
  trimRecording,
} from './lib/scenario-analysis.mjs';
import { driving, makeRecording, scripts, T0, TRACK_M } from './lib/synthetic-run.mjs';

const analyseRun = (script, opts) => analyse(readRecording(makeRecording(script, opts)));
const near = (actual, expected, tol, what) =>
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${what}: ${actual} is not within ${tol} of ${expected}`,
  );

describe('decodeField', () => {
  it('follows the wire rules: "" is missing, never 0', () => {
    assert.equal(decodeField('Speed', ''), null);
    assert.equal(decodeField('Speed', '42.37'), 42.37);
    assert.equal(decodeField('OnPitRoad', 'true'), true);
    assert.deepEqual(decodeField('CarIdxOnPitRoad', '[0,1,0]'), [0, 1, 0]);
  });
  it('leaves the client id a string even when it looks numeric', () => {
    assert.equal(decodeField('_client', '12345'), '12345');
  });
});

describe('readRecording', () => {
  it('says to record with --full when a recording has no entries', () => {
    assert.throws(() => readRecording([{ kind: 'heartbeat', t: 1 }]), /--full/);
  });
  it('skips a line cut short by Ctrl+C', () => {
    const lines = makeRecording(scripts.spin, { durationS: 1 }).map((l) => JSON.stringify(l));
    lines.push('{"kind":"live_ent');
    assert.ok(readRecording(lines).entries.length > 0);
  });
  it('times entries from the publisher clock, from the first', () => {
    const { entries } = readRecording(makeRecording(scripts.spin, { durationS: 2 }));
    assert.equal(entries[0].time, 0);
    near(entries.at(-1).time, 2, 0.02, 'last entry');
  });
});

describe('derived speed', () => {
  const samples = buildSamples(
    readRecording(makeRecording(scripts.spin, { durationS: 40 })).entries,
  );
  it('estimates the track length from the player Speed', () => {
    near(estimateTrackLengthM(samples, 0), TRACK_M, TRACK_M * 0.05, 'track length');
  });
  it('reads the speed across the start line (the car starts at 90% of the lap)', () => {
    const series = carSeries(samples, 0, TRACK_M);
    const crossing = series.filter((s) => s.time > 8 && s.time < 11 && s.speed !== null);
    assert.ok(crossing.length > 0);
    for (const s of crossing) near(s.speed, 55, 3, `speed at ${s.time}`);
  });
  it('has no speed for a car that is not in the world', () => {
    const crash = buildSamples(readRecording(makeRecording(scripts.crash)).entries);
    const series = carSeries(crash, 0, TRACK_M);
    const towed = series.find((s) => s.time > 30);
    assert.equal(towed.surface, -1);
    assert.equal(towed.speed, null);
  });
});

describe('a crash, tow, repair and rejoin', () => {
  const r = analyseRun(scripts.crash);
  it('marks the events the data itself marks', () => {
    const at = (kind) => r.anchors.find((a) => a.kind === kind)?.time;
    near(at('incident_rise'), 20, 0.1, 'incident rise');
    near(at('tow_start'), 25, 0.1, 'tow start');
    near(at('tow_end'), 45, 0.1, 'tow end');
    near(at('repair_start'), 45, 0.1, 'repair start');
    near(at('repair_end'), 75, 0.1, 'repair end');
    assert.ok(r.anchors.some((a) => a.kind === 'surface_change' && a.detail.includes('3 → 0')));
    assert.ok(r.anchors.some((a) => a.kind === 'surface_change' && a.detail.includes('0 → -1')));
  });
  it('finds one incident in the direct view and the same one from CarIdx alone', () => {
    assert.equal(r.incidents.length, 1);
    const { direct, inferred } = r.incidents[0];
    assert.ok(inferred, 'the inferred rules saw it');
    assert.equal(inferred.outcome, 'towed');
    near(direct.towed.start, 25, 0.1, 'direct tow start');
    near(inferred.towed.start, 25, 0.1, 'inferred tow start');
    near(inferred.towed.end, 45, 0.1, 'inferred tow end');
    assert.equal(direct.repairPeak, 30);
  });
  it('agrees on every phase to within two seconds', () => {
    for (const c of r.incidents[0].comparison) {
      assert.notEqual(c.inferred, null, `${c.name} is missing from the inferred view`);
      near(c.lagS, 0, 2, `${c.name} lag`);
    }
  });
  it('sees the repair as a stall dwell that followed a tow', () => {
    assert.equal(r.stallDwells.length, 1);
    near(r.stallDwells[0].duration, 31, 2, 'dwell');
    assert.equal(r.stallDwells[0].afterTow, true);
  });
  it('reads the counting variables: seconds, counting down', () => {
    const [tow] = r.countdowns.PlayerCarTowTime.runs;
    assert.equal(tow.countsDown, true);
    near(tow.perSecond, 1, 0.05, 'tow time per second');
    const [repair] = r.countdowns.PitRepairLeft.runs;
    assert.equal(repair.peak, 30);
    near(repair.perSecond, 1, 0.05, 'repair time per second');
    assert.equal(r.countdowns.PlayerCarTowTime.negatives, 0);
  });
  it('gives a timeline with both columns around the contact', () => {
    const t = r.timelines.find((x) => x.anchor.kind === 'incident_rise');
    assert.ok(
      t.rows.some((row) => row.column === 'direct' && row.variable === 'PlayerCarMyIncidentCount'),
    );
    assert.ok(
      t.rows.some((row) => row.column === 'inferred' && row.variable === 'CarIdxTrackSurface'),
    );
  });
});

describe('with only the CarIdx entries (a teammate driving)', () => {
  const r = analyseRun(scripts.crash, { direct: false });
  it('has no direct view, and still sees the tow, the stall and the rejoin', () => {
    assert.equal(r.hasDirectView, false);
    assert.equal(r.incidents.length, 0);
    assert.equal(r.inferredOnly.length, 1);
    const [inc] = r.inferredOnly;
    assert.equal(inc.outcome, 'towed');
    near(inc.towed.start, 25, 0.1, 'tow start');
    near(inc.stall.start, 45, 0.1, 'stall start');
    near(inc.rejoinAt, 80, 1.5, 'rejoin');
  });
});

describe('what must not be taken for an incident', () => {
  it('a spin that recovers is stopped, not towed or repaired', () => {
    const r = analyseRun(scripts.spin);
    assert.equal(r.incidents.length, 0);
    assert.equal(r.inferredOnly.length, 1);
    const [inc] = r.inferredOnly;
    assert.equal(inc.outcome, 'recovered');
    assert.equal(inc.towed, null);
    assert.equal(inc.stall, null);
    assert.equal(r.stallDwells.length, 0);
  });
  it('a normal pit stop opens no incident and is not a long dwell', () => {
    const r = analyseRun(scripts.stop(20));
    assert.equal(r.inferredOnly.length, 0);
    assert.equal(r.stallDwells.length, 1);
    assert.equal(r.stallDwells[0].longDwell, false);
    assert.equal(r.stallDwells[0].afterTow, false);
  });
  it('a stop much longer than a normal one is flagged as a probable repair', () => {
    const r = analyseRun(scripts.stop(120), { durationS: 160 });
    assert.equal(r.inferredOnly.length, 0);
    assert.equal(r.stallDwells[0].longDwell, true);
  });
  it('a car stopped on the grid is not an incident', () => {
    const r = analyseRun((t) => (t < 30 ? { speed: 0, surface: 3, onPit: false } : driving), {
      durationS: 60,
    });
    assert.equal(r.inferredOnly.length, 0);
  });
});

describe('countdownRuns', () => {
  it('reports a rise, which a countdown never has', () => {
    const [run] = countdownRuns([
      { time: 0, value: 10 },
      { time: 1, value: 9 },
      { time: 2, value: 12 },
      { time: 3, value: 0 },
    ]);
    assert.equal(run.countsDown, false);
    assert.equal(run.maxRise, 3);
    assert.equal(run.peak, 12);
  });
});

describe('trimRecording', () => {
  const lines = makeRecording(scripts.crash);
  it('keeps the entries inside the window and the session event before it', () => {
    const out = trimRecording(lines, 18, 28);
    assert.equal(out[0].kind, 'session_event');
    assert.equal(out[0].snapshot, true);
    const entries = out.filter((l) => l.kind.endsWith('_entry'));
    const times = entries.map((l) => (Number(l.fields._ts) - T0) / 1000);
    assert.ok(Math.min(...times) >= 18 && Math.max(...times) <= 28);
    near(Math.max(...times) - Math.min(...times), 10, 0.1, 'window');
  });
  it('a trimmed window is itself a recording the report can read', () => {
    const out = trimRecording(lines, 15, 50);
    const r = analyse(readRecording(out));
    assert.equal(r.incidents.length, 1);
  });
});

describe('ibtCountdowns', () => {
  it('reads the counting variables out of an ibt-extract changes.csv', () => {
    const csv = [
      'record,SessionTime,variable,from,to',
      '10,1.0,PitRepairLeft,,30',
      '11,2.0,PitRepairLeft,30,29',
      '12,3.0,PitRepairLeft,29,0',
    ].join('\n');
    const { PitRepairLeft, PlayerCarTowTime } = ibtCountdowns(csv);
    assert.equal(PitRepairLeft[0].startValue, 30);
    assert.equal(PitRepairLeft[0].countsDown, true);
    assert.equal(PlayerCarTowTime.length, 0);
  });
});
