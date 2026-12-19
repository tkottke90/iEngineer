import { expect } from 'chai';
import { stub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { ResultCache, stableKey } from './result-cache.js';

describe('ResultCache', () => {
  it(`should run once and answer the same key from the cache after ${TestTypes.ORCHESTRATION}`, async () => {
    const cache = new ResultCache<number>(10);
    const run = stub().resolves(7);

    expect(await cache.get('k', run)).to.equal(7);
    expect(await cache.get('k', run)).to.equal(7);
    expect(run.callCount).to.equal(1);
  });

  it(`should share one run between requests that arrive together ${TestTypes.ORCHESTRATION}`, async () => {
    const cache = new ResultCache<number>(10);
    let release!: (v: number) => void;
    const run = stub().returns(new Promise<number>((r) => (release = r)));

    const both = Promise.all([cache.get('k', run), cache.get('k', run)]);
    release(3);

    expect(await both).to.deep.equal([3, 3]);
    expect(run.callCount).to.equal(1);
  });

  it(`should run again for a new key ${TestTypes.ORCHESTRATION}`, async () => {
    const cache = new ResultCache<number>(10);
    const run = stub().resolves(1);

    await cache.get('a', run);
    await cache.get('b', run);

    expect(run.callCount).to.equal(2);
  });

  it(`should keep no failed run, so the next asks again ${TestTypes.ORCHESTRATION}`, async () => {
    const cache = new ResultCache<number>(10);
    const run = stub();
    run.onFirstCall().rejects(new Error('timeout'));
    run.onSecondCall().resolves(2);

    let caught: unknown;
    try {
      await cache.get('k', run);
    } catch (err) {
      caught = err;
    }
    expect((caught as Error).message).to.equal('timeout');
    expect(await cache.get('k', run)).to.equal(2);
  });

  it(`should drop the least recently used past its size ${TestTypes.ORCHESTRATION}`, async () => {
    const cache = new ResultCache<number>(2);
    const run = stub().resolves(1);

    await cache.get('a', run);
    await cache.get('b', run);
    await cache.get('a', run); // a is now the most recent
    await cache.get('c', run); // b goes

    expect(cache.size).to.equal(2);
    await cache.get('a', run);
    await cache.get('b', run);
    expect(run.callCount).to.equal(4);
  });
});

describe('stableKey', () => {
  it(`should give two objects with the same keys in another order one key ${TestTypes.UNIT}`, () => {
    expect(stableKey({ a: 1, b: { c: 2, d: 3 } })).to.equal(stableKey({ b: { d: 3, c: 2 }, a: 1 }));
  });

  it(`should keep an array's order ${TestTypes.UNIT}`, () => {
    expect(stableKey(['a', 'b'])).to.not.equal(stableKey(['b', 'a']));
  });

  it(`should give maps with the same entries one key, whatever their order ${TestTypes.UNIT}`, () => {
    expect(
      stableKey(
        new Map([
          ['x', 1],
          ['y', 2],
        ]),
      ),
    ).to.equal(
      stableKey(
        new Map([
          ['y', 2],
          ['x', 1],
        ]),
      ),
    );
  });

  it(`should leave out a key whose value is undefined ${TestTypes.UNIT}`, () => {
    expect(stableKey({ a: 1, b: undefined })).to.equal(stableKey({ a: 1 }));
  });
});
