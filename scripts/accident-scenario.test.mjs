import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  accidentLength,
  accidentState,
  KINDS,
  phases,
  repairStartS,
} from './lib/accident-scenario.mjs';
import { PLAYER_LIVE, PLAYER_SESSION } from './lib/car-scope.mjs';
import { readRecording } from './lib/scenario-analysis.mjs';

const near = (actual, expected, tol, what) =>
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${what}: ${actual} is not within ${tol} of ${expected}`,
  );

describe('the scenario model', () => {
  const opts = { stoppedS: 5, towS: 20, repairS: 40, optRepairS: 10 };
  it('runs the tow in order, ending back on track', () => {
    assert.deepEqual(
      phases('tow', opts).map((p) => p.name),
      ['stopped', 'flash', 'tow', 'repair', 'optional', 'release', 'exit'],
    );
    assert.equal(accidentState('tow', accidentLength('tow', opts) + 0.1, opts), null);
  });
  it('is in the stall, on pit road, for the whole tow, with the tow time counting down there', () => {
    const at = (s) => accidentState('tow', s, opts);
    assert.equal(at(1).surface, 0);
    assert.equal(at(5.1).surface, -1);
    assert.equal(at(5.1).towTime, 20);
    const wait = at(15);
    assert.equal(wait.surface, 1);
    assert.equal(wait.inStall, true);
    assert.equal(wait.onPitRoad, true);
    assert.equal(wait.pitstopActive, false, 'the stop has not started during the tow wait');
    near(wait.towTime, 10.2, 0.01, 'tow time');
    assert.equal(wait.repairLeft, 0);
    assert.equal(wait.optRepairLeft, 0);
  });
  it('counts the repair down with the optional repair held, then counts that down', () => {
    const at = (s) => accidentState('tow', s, opts);
    const repairing = at(25.2 + 10);
    assert.equal(repairing.phase, 'repair');
    assert.equal(repairing.pitstopActive, true);
    near(repairing.repairLeft, 30, 0.01, 'repair left');
    assert.equal(repairing.optRepairLeft, 10, 'held at its start value');
    const optional = at(25.2 + 40 + 4);
    assert.equal(optional.phase, 'optional');
    assert.equal(optional.repairLeft, 0);
    near(optional.optRepairLeft, 6, 0.01, 'optional repair left');
  });
  it('leaves the stall after the last counter, then pit road, then the track', () => {
    const names = phases('tow', opts).map((p) => p.name);
    assert.deepEqual(names.slice(-2), ['release', 'exit']);
    const release = accidentState('tow', repairStartS('tow', opts) + 40 + 10 + 0.4, opts);
    assert.equal(release.inStall, true);
    assert.equal(release.pitstopActive, false);
    const exit = accidentState('tow', accidentLength('tow', opts) - 1, opts);
    assert.equal(exit.surface, 2);
    assert.equal(exit.inStall, false);
  });
  it('has no repair after a tow with nothing to repair', () => {
    const names = phases('tow-no-repair', { ...opts }).map((p) => p.name);
    assert.deepEqual(names, ['stopped', 'flash', 'tow', 'release', 'exit']);
    assert.equal(repairStartS('tow-no-repair', opts), null);
  });
  it('drives to the pits when it is not towed: the stop starts on arrival, with 0 before it', () => {
    const o = { driveS: 10, approachS: 15, repairS: 30, optRepairS: 5 };
    const approach = accidentState('drive-in', 20, o);
    assert.equal(approach.surface, 2);
    assert.equal(approach.repairLeft, 0);
    assert.equal(approach.towTime, 0);
    const arrival = accidentState('drive-in', 25.5, o);
    assert.equal(arrival.surface, 1);
    assert.equal(arrival.pitstopActive, true);
    near(arrival.repairLeft, 29.5, 0.01, 'repair left');
    assert.equal(repairStartS('drive-in', o), 25);
  });
  it('leaving the car turns the Car-scope fields off after a second, the counters running on', () => {
    const o = { ...opts, leaveCarAt: 30, leaveCarS: 10 };
    const state = (s) => accidentState('tow', s, o);
    assert.equal(state(29).inCar, true);
    const justOut = state(30.5);
    assert.equal(justOut.inCar, false);
    assert.equal(justOut.carScope, true, 'the client waits a second');
    const out = state(32);
    assert.equal(out.inCar, false);
    assert.equal(out.carScope, false);
    assert.equal(out.phase, 'repair');
    assert.ok(out.repairLeft > 0, 'the counter keeps running while the fields are not sent');
    assert.equal(out.towTime, 0);
    const back = state(41);
    assert.equal(back.inCar, true);
    near(back.repairLeft, 25.2 + 40 - 41, 0.01, 'the counter ran on unseen');
  });
  it('refuses a kind it does not know', () => {
    assert.throws(() => accidentState('spin', 1), /unknown accident kind/);
    assert.ok(KINDS.includes('tow'));
  });
});

// ---- the model against the recordings

const dir = new URL('../fixtures/crash-telemetry/', import.meta.url);
const load = (name) => {
  const lines = readFileSync(new URL(`${name}.jsonl`, dir), 'utf8')
    .split('\n')
    .filter(Boolean);
  const labels = JSON.parse(readFileSync(new URL(`${name}.labels.json`, dir), 'utf8'));
  return { rec: readRecording(lines), labels };
};
const anchor = (labels, kind) => labels.anchors.find((a) => a.kind === kind);
const valueOf = (a) => Number(a.detail.split(' ').at(-1));

/** The model's options, read from what the fixture shows. */
function optionsFrom(kind, { rec, labels }) {
  const o = {};
  const tow = anchor(labels, 'tow_start');
  const repair = anchor(labels, 'repair_start');
  if (kind !== 'drive-in') o.towS = valueOf(tow);
  if (repair) {
    o.repairS = valueOf(repair);
    const opt = rec.entries.find(
      (e) => e.time >= repair.time && e.stream === 'session' && e.f.PitOptRepairLeft > 0,
    );
    o.optRepairS = opt?.f.PitOptRepairLeft ?? 0;
  }
  if (kind !== 'drive-in') {
    const toFlash = labels.anchors.some(
      (a) =>
        a.kind === 'surface_change' && a.detail.endsWith('→ -1') && Math.abs(a.time - tow.time) < 1,
    );
    o.flashS = toFlash ? 0.2 : 0;
  }
  const out = anchor(labels, 'out_of_car');
  const back = anchor(labels, 'in_car');
  return { o, out, back };
}

// stream, field, the model's key, tolerance (null: equal), whether only sent with the driver in the car
// Dropped by the real client while out of the car, and not by the simulator (it sends these in the lean stream).
const KNOWN_GAP = { live: [], session: ['PlayerCarClassPosition', 'PlayerCarPosition'] };

const CHECKS = [
  ['live', 'PlayerCarTowTime', 'towTime', 0.6, false],
  ['live', 'PlayerCarInPitStall', 'inStall', null, true],
  ['live', 'PitstopActive', 'pitstopActive', null, true],
  ['live', 'OnPitRoad', 'onPitRoad', null, true],
  ['session', 'PitRepairLeft', 'repairLeft', 1.2, true],
  ['session', 'PitOptRepairLeft', 'optRepairLeft', 1.2, true],
];

describe('the model against the recorded fixtures', () => {
  for (const [name, kind] of [
    ['tow-repair', 'tow'],
    ['tow-repair-leave-car', 'tow'],
    ['tow-no-repair', 'tow-no-repair'],
    ['drive-in-repair', 'drive-in'],
  ]) {
    it(`${name}: every recorded state is the model's, outside the phase edges`, () => {
      const fixture = load(name);
      const { o, out, back } = optionsFrom(kind, fixture);
      const anchorAt =
        kind === 'drive-in'
          ? anchor(fixture.labels, 'stall_in')
          : anchor(fixture.labels, 'tow_start');
      // The model second at which the fixture's anchor is.
      const base =
        kind === 'drive-in'
          ? 10 + 15 // driveS + approachS: the arrival in the stall
          : 5; // stoppedS: the tow starts
      const opts = { ...o };
      const toModel = (t) => t - anchorAt.time + base;
      if (out) {
        opts.leaveCarAt = toModel(out.time);
        opts.leaveCarS = back.time - out.time;
      }
      const edges = phases(kind, opts).flatMap((p) => [p.from, p.to]);
      if (out) edges.push(opts.leaveCarAt + 1, opts.leaveCarAt, opts.leaveCarAt + opts.leaveCarS);
      let compared = 0;
      for (const e of rec(fixture)) {
        const s = toModel(e.time);
        const state = accidentState(kind, s, opts);
        if (!state || s < base || edges.some((x) => Math.abs(s - x) < 1.5)) continue;
        for (const [stream, field, key, tol, carOnly] of CHECKS) {
          if (e.stream !== stream) continue;
          const seen = e.f[field];
          if (carOnly && !state.carScope) {
            assert.equal(seen, undefined, `${field} at ${e.time}: sent while the driver was out`);
          } else if (seen !== undefined && seen !== null) {
            compared++;
            if (tol === null) assert.equal(seen, state[key], `${field} at ${e.time} (model ${s})`);
            else near(seen, state[key], tol, `${field} at ${e.time} (model ${s.toFixed(1)})`);
          }
        }
        if (e.stream === 'live' && e.f.CarIdxTrackSurface?.[0] !== undefined)
          assert.equal(e.f.CarIdxTrackSurface[0], state.surface, `surface at ${e.time}`);
      }
      assert.ok(compared > 200, `only ${compared} values compared`);
    });
  }

  it('repair-leave-car: the simulator drops what the client dropped, and only that', () => {
    const { rec, labels } = load('repair-leave-car');
    const out = anchor(labels, 'out_of_car').time + 1.2; // the client waits a second
    const back = anchor(labels, 'in_car').time - 0.1;
    for (const [stream, list] of [
      ['live', PLAYER_LIVE],
      ['session', PLAYER_SESSION],
    ]) {
      const fieldsOf = (keep) =>
        new Set(
          rec.entries
            .filter((e) => e.stream === stream && keep(e.time))
            .flatMap((e) => Object.keys(e.f)),
        );
      const inCar = fieldsOf((t) => t < out - 1.3);
      const away = fieldsOf((t) => t > out && t < back);
      const dropped = new Set([...inCar].filter((f) => !away.has(f)));
      for (const f of list) {
        if (inCar.has(f))
          assert.ok(dropped.has(f), `${f} is sent while the driver is out of the car`);
        assert.ok(!away.has(f), `${f} was sent while the driver was out of the car`);
      }
      // What the client drops and the simulator still sends: the lean stream is not a copy of it.
      const gap = [...dropped].filter((f) => !list.includes(f)).sort();
      assert.deepEqual(gap, KNOWN_GAP[stream], `${stream} fields dropped but not in car-scope.mjs`);
    }
    assert.ok(accidentState('tow', 9, { leaveCarAt: 5, leaveCarS: 5 }).carScope === false);
  });
});

function rec({ rec: recording }) {
  return recording.entries;
}
