// Ported from apps/hub-server/tests/unit/explorer/refresher.test.ts.
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createRefresher } from './refresher.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('createRefresher', () => {
  it(`coalesces a burst of changes into one rebuild ${TestTypes.UNIT}`, async () => {
    let runs = 0;
    const r = createRefresher({
      run: async () => void runs++,
      minIntervalMs: 30,
      periodicMs: 10_000,
    });
    for (let i = 0; i < 20; i++) r.notify('lap');
    await wait(80);
    r.stop();
    expect(runs).to.equal(1);
  });

  it(`ignores telemetry frames ${TestTypes.UNIT}`, async () => {
    let runs = 0;
    const r = createRefresher({
      run: async () => void runs++,
      minIntervalMs: 10,
      periodicMs: 10_000,
    });
    for (let i = 0; i < 50; i++) r.notify('live');
    await wait(40);
    r.stop();
    expect(runs).to.equal(0);
  });

  it(`rebuilds at most once per interval, and again for a change that arrived meanwhile ${TestTypes.UNIT}`, async () => {
    const at: number[] = [];
    const r = createRefresher({
      run: async () => void at.push(Date.now()),
      minIntervalMs: 60,
      periodicMs: 10_000,
    });
    r.notify('pit_stop');
    await wait(20);
    r.notify('lap');
    await wait(120);
    r.stop();
    expect(at).to.have.length(2);
    expect(at[1] - at[0]).to.be.at.least(55);
  });

  it(`survives a failing rebuild ${TestTypes.UNIT}`, async () => {
    let runs = 0;
    const r = createRefresher({
      run: async () => {
        runs++;
        throw new Error('db down');
      },
      minIntervalMs: 10,
      periodicMs: 10_000,
    });
    r.notify('lap');
    await wait(30);
    r.notify('lap');
    await wait(40);
    r.stop();
    expect(runs).to.equal(2);
  });

  it(`keeps going on its own between changes ${TestTypes.UNIT}`, async () => {
    let runs = 0;
    const r = createRefresher({ run: async () => void runs++, minIntervalMs: 5, periodicMs: 20 });
    await wait(150);
    r.stop();
    expect(runs).to.be.greaterThan(1);
  });

  it(`does nothing after stop ${TestTypes.UNIT}`, async () => {
    let runs = 0;
    const r = createRefresher({
      run: async () => void runs++,
      minIntervalMs: 10,
      periodicMs: 10_000,
    });
    r.stop();
    r.notify('lap');
    await wait(40);
    expect(runs).to.equal(0);
  });
  it(`reacts to its own triggers only, and a fast reason sooner than the minimum interval ${TestTypes.UNIT}`, async () => {
    const at: number[] = [];
    const r = createRefresher({
      run: async () => void at.push(Date.now()),
      minIntervalMs: 200,
      periodicMs: 10_000,
      triggers: new Set(['session']),
      fast: { reasons: new Set(['camera']), intervalMs: 10 },
      label: 'test',
    });
    r.notify('lap'); // not one of its triggers
    await wait(40);
    expect(at).to.have.length(0);
    r.notify('session'); // due only after the long interval
    r.notify('camera'); // sooner one replaces the pending one
    await wait(60);
    r.stop();
    expect(at).to.have.length(1);
  });
});
