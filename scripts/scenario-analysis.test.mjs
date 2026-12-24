import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analyse,
  anonymiseRecording,
  buildSamples,
  carSeries,
  countdownRuns,
  decodeField,
  estimateTrackLengthM,
  ibtCountdowns,
  keepFields,
  readRecording,
  thinRecording,
  trimRecording,
} from './lib/scenario-analysis.mjs';
import { APP_FIELDS } from './lib/app-fields.mjs';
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
    const towed = series.find((s) => s.surface === -1);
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
    assert.equal(inferred.towed.end, null, 'the tow wait is in the stall: no end to see');
    assert.equal(inferred.stall.arrivedBy, 'teleport');
    assert.equal(direct.repairPeak, 30);
  });
  it('agrees to within two seconds on every phase CarIdx can show', () => {
    const rows = Object.fromEntries(r.incidents[0].comparison.map((c) => [c.name, c]));
    for (const name of ['stopped', 'towStart', 'stallIn', 'stallOut', 'rejoin']) {
      assert.notEqual(rows[name].inferred, null, `${name} is missing from the inferred view`);
      near(rows[name].lagS, 0, 2, `${name} lag`);
    }
    for (const name of ['towEnd', 'repairStart', 'repairEnd'])
      assert.equal(rows[name].inferred, null, `${name} is not visible in CarIdx`);
  });
  it('sees the repair as a stall dwell that followed a tow', () => {
    assert.equal(r.stallDwells.length, 1);
    near(r.stallDwells[0].duration, 50, 2, 'dwell');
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
    near(inc.stall.start, 25.2, 0.1, 'stall start');
    near(inc.rejoinAt, 80, 1.5, 'rejoin');
  });
});

describe('patterns seen in the staged runs', () => {
  const inStall = { pct: 0.97, speed: 0, surface: 1, onPit: true, inStall: true };
  it('a tow from the track straight into the stall is an incident of its own', () => {
    const r = analyseRun((t) => (t < 20 ? driving : { ...inStall, incidents: 2, tow: 60 - t }), {
      durationS: 60,
    });
    assert.equal(r.inferredOnly.length + r.incidents.filter((i) => i.inferred).length, 1);
    const inc = r.incidents[0].inferred;
    assert.equal(inc.opened, 'teleport');
    assert.equal(inc.outcome, 'towed');
    assert.equal(inc.stall.arrivedBy, 'teleport');
  });
  it('matches a direct contact to the stop that comes up to 3 minutes later', () => {
    const late = (t) => {
      if (t < 20) return driving;
      if (t < 60) return { ...driving, incidents: 4 };
      if (t < 70) return { speed: 0, surface: 0, onPit: false, incidents: 4 };
      return { ...inStall, incidents: 4, tow: 100 - t };
    };
    const r = analyseRun(late, { durationS: 100 });
    assert.equal(r.incidents.length, 1);
    assert.ok(r.incidents[0].inferred, 'the stop 40 s after the contact is the same incident');
    assert.equal(r.incidents[0].inferred.outcome, 'towed');
  });
  it('a car that recovers and then sits in the stall for a long repair was pitted for it', () => {
    const drivenIn = (t) => {
      if (t < 20) return driving;
      if (t < 25) return { speed: 0, surface: 0, onPit: false, incidents: 4 };
      if (t < 40) return { ...driving, incidents: 4 };
      if (t < 42) return { speed: 20, surface: 2, onPit: true, incidents: 4 };
      if (t < 160) return { ...inStall, incidents: 4, repair: 160 - t };
      if (t < 164) return { speed: (t - 160) * 5, surface: 2, onPit: true, incidents: 4 };
      return { ...driving, incidents: 4 };
    };
    const r = analyseRun(drivenIn, { durationS: 200 });
    const { direct, inferred } = r.incidents[0];
    assert.equal(inferred.outcome, 'pitted');
    assert.equal(inferred.stall.arrivedBy, 'drove');
    assert.equal(inferred.stall.linked, true);
    near(inferred.stall.start, 42, 1, 'stall start');
    near(inferred.rejoinAt, 165, 3, 'rejoin after the repair');
    near(direct.rejoinAt, 165, 3, 'direct rejoin');
  });
  it('a long dwell after a hit on pit road (the car never stopped on track) is still the repair', () => {
    const pitRoad = (t) => {
      if (t < 20) return driving;
      if (t < 22) return { speed: 20, surface: 2, onPit: true, incidents: 2 };
      if (t < 130) return { ...inStall, incidents: 2 };
      if (t < 134) return { speed: (t - 130) * 5, surface: 2, onPit: true, incidents: 2 };
      return { ...driving, incidents: 2 };
    };
    const r = analyseRun(pitRoad, { durationS: 170 });
    assert.equal(r.incidents[0].inferred.opened, 'dwell');
    assert.equal(r.incidents[0].inferred.outcome, 'pitted');
  });
});

describe('a field the entries leave out', () => {
  it('is unknown, not 0: no repair end or restart is marked across the gap', () => {
    const lines = makeRecording(scripts.crash).map((l) => {
      const t = l.kind === 'session_entry' ? (Number(l.fields._ts) - T0) / 1000 : 0;
      if (t > 60 && t < 64) delete l.fields.PitRepairLeft;
      return l;
    });
    const kinds = analyse(readRecording(lines)).anchors.map((a) => a.kind);
    assert.equal(kinds.filter((k) => k === 'repair_start').length, 1);
    assert.equal(kinds.filter((k) => k === 'repair_end').length, 1);
  });
});

describe('a stretch with no entries (the driver in the lobby)', () => {
  const lines = makeRecording(scripts.crash).filter((l) => {
    const t = l.fields ? (Number(l.fields._ts) - T0) / 1000 : 0;
    return !(t > 40 && t < 50);
  });
  const r = analyse(readRecording(lines));
  it('is reported as a gap', () => {
    assert.equal(r.gaps.length, 1);
    near(r.gaps[0].to - r.gaps[0].from, 10, 0.2, 'gap');
  });
  it('is not counted as time seen in the stall', () => {
    near(r.stallDwells[0].unseenS, 10, 0.2, 'unseen time in the dwell');
  });
});

describe('cutting a fixture', () => {
  const outOfCar = (t) => (t >= 30 && t < 40 ? { ...driving, out: true } : driving);
  const lines = makeRecording(outOfCar, { durationS: 60 });
  it('marks the driver leaving and returning the car', () => {
    const r = analyse(readRecording(lines));
    const at = (kind) => r.anchors.find((a) => a.kind === kind)?.time;
    near(at('out_of_car'), 30, 0.1, 'out of the car');
    near(at('in_car'), 40, 0.1, 'back in the car');
    assert.equal(r.anchors.filter((a) => a.kind === 'repair_end').length, 0);
  });
  it('keeps only the named fields, and a field the entry lacked stays lacking', () => {
    const withExtra = lines.map((l) =>
      l.fields ? { ...l, fields: { ...l.fields, SomethingElse: '1' } } : l,
    );
    const kept = keepFields(withExtra, APP_FIELDS).filter((l) => l.fields);
    assert.ok(kept.every((l) => !('SomethingElse' in l.fields)));
    const out = kept.find((l) => l.kind === 'live_entry' && l.fields.IsOnTrack === 'false');
    assert.ok(!('Speed' in out.fields), 'Speed was not sent while out of the car');
    assert.ok('PlayerCarTowTime' in out.fields, 'the tow time is Client scope: still sent');
  });
  it('thins a quiet stretch but keeps full rate around a change', () => {
    const thin = thinRecording(lines);
    const live = (ls) => ls.filter((l) => l.kind === 'live_entry');
    assert.ok(live(thin).length < live(lines).length * 0.4, 'a quiet minute thins hard');
    const near30 = live(thin).filter((l) => Math.abs((Number(l.fields._ts) - T0) / 1000 - 30) < 1);
    assert.ok(near30.length > 50, `full rate around the change: ${near30.length}`);
  });
  it('replaces the driver and client identity, and leaves the telemetry as recorded', () => {
    const lines = [
      {
        t: 1,
        kind: 'session_event',
        payload: {
          client_id: 'abc',
          drivers: [
            {
              car_idx: 0,
              user_name: 'A Person',
              team_name: 'A Person',
              abbrev_name: 'Person',
              user_id: 841653,
              car_number: '64',
            },
          ],
        },
      },
      { t: 2, kind: 'connection', payload: { status: 'Connected', client_id: 'abc' } },
      { t: 3, kind: 'live_entry', id: '1-0', fields: { _ts: '3', _client: 'abc', Speed: '12.5' } },
    ];
    const out = anonymiseRecording(lines);
    const text = JSON.stringify(out);
    for (const secret of ['A Person', 'Person"', '841653', 'abc'])
      assert.ok(!text.includes(secret), `${secret} is still there`);
    assert.equal(out[0].payload.drivers[0].car_number, '64');
    assert.equal(out[2].fields.Speed, '12.5');
  });
  it('a thinned cut still reads as the same incident', () => {
    const crash = makeRecording(scripts.crash);
    const cut = thinRecording(keepFields(crash, APP_FIELDS));
    const r = analyse(readRecording(cut));
    assert.equal(r.incidents.length, 1);
    near(r.incidents[0].direct.towed.start, 25, 0.2, 'tow start');
    near(r.incidents[0].direct.rejoinAt, 80, 1.5, 'rejoin');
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
