import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planReplay } from './lib/fixture-replay.mjs';
import { trimRecording } from './lib/scenario-analysis.mjs';
import { makeRecording, scripts } from './lib/synthetic-run.mjs';

const fixture = trimRecording(makeRecording(scripts.crash), 18, 30);
const START = 5_000_000_000_000;
const field = (step, name) => {
  const i = step.args.indexOf(name);
  return i === -1 ? undefined : step.args[i + 1];
};

describe('planReplay', () => {
  it('re-stamps _ts from the start, keeping the recorded gaps', () => {
    const { steps } = planReplay(fixture, { startMs: START });
    const live = steps.filter((s) => s.args[0] === 'iracing:telemetry:live');
    const gaps = live
      .slice(1)
      .map((s, i) => Number(field(s, '_ts')) - Number(field(live[i], '_ts')));
    assert.equal(Number(field(live[0], '_ts')), START);
    // 60 Hz, as recorded: the gaps are 16 or 17 ms, never the replay's own scheduling.
    assert.ok(
      gaps.every((g) => g >= 15 && g <= 18),
      `gaps: ${[...new Set(gaps)]}`,
    );
  });
  it('compresses time by the speed, in the schedule and in _ts', () => {
    const slow = planReplay(fixture, { startMs: START, speed: 1 });
    const fast = planReplay(fixture, { startMs: START, speed: 4 });
    assert.ok(Math.abs(slow.durationMs / 4 - fast.durationMs) < 5);
    const last = fast.steps.at(-1);
    assert.equal(Number(field(last, '_ts')), Math.round(START + last.atMs));
  });
  it('trims each stream as the simulator does', () => {
    const { steps } = planReplay(fixture, { startMs: START });
    const live = steps.find((s) => s.args[0] === 'iracing:telemetry:live');
    const session = steps.find((s) => s.args[0] === 'iracing:telemetry:session');
    assert.deepEqual(live.args.slice(1, 5), ['MAXLEN', '~', '3600', '*']);
    assert.deepEqual(session.args.slice(1, 5), ['MAXLEN', '~', '900', '*']);
  });
  it('publishes a connection event, then the session event, before any telemetry', () => {
    const { steps, clientId } = planReplay(fixture, { startMs: START, clientId: 'replay-1' });
    assert.equal(clientId, 'replay-1');
    assert.equal(steps[0].args[0], 'iracing:events:connection');
    assert.equal(JSON.parse(steps[0].args[3]).status, 'Connected');
    assert.equal(JSON.parse(steps[0].args[3]).client_id, 'replay-1');
    assert.equal(steps[1].args[0], 'iracing:events:session');
    assert.equal(steps[1].atMs, 0);
  });
  it('replaces the client id on every entry only when asked', () => {
    const kept = planReplay(fixture, { startMs: START });
    const replaced = planReplay(fixture, { startMs: START, clientId: 'replay-1' });
    const entry = (plan) => plan.steps.find((s) => s.args[0] === 'iracing:telemetry:live');
    assert.equal(field(entry(kept), '_client'), undefined); // the synthetic run has none
    assert.equal(field(entry(replaced), '_client'), 'replay-1');
  });
  it('can make the replay a new session', () => {
    const { steps } = planReplay(fixture, { startMs: START, subSession: 4242 });
    const payload = JSON.parse(steps.find((s) => s.args[0] === 'iracing:events:session').args[3]);
    assert.equal(payload.sub_session_id, 4242);
  });
  it('refuses a recording with no entries', () => {
    assert.throws(
      () => planReplay([{ kind: 'heartbeat', t: 1 }], { startMs: START }),
      /no live_entry/,
    );
  });
});
