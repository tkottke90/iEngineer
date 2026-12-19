import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { UserLimiter } from './user-limiter.js';

/** A task that runs until `finish` is called, recording that it started. */
function gate(log: string[], name: string) {
  let finish!: () => void;
  const done = new Promise<void>((r) => (finish = r));
  return {
    task: async () => {
      log.push(`start ${name}`);
      await done;
      return name;
    },
    finish: () => finish(),
  };
}
const tick = () => new Promise((r) => setImmediate(r));

describe('UserLimiter', () => {
  it(`should run up to the limit for one user at once ${TestTypes.UNIT}`, async () => {
    const log: string[] = [];
    const limiter = new UserLimiter(2);
    const a = gate(log, 'a');
    const b = gate(log, 'b');
    void limiter.run(1, a.task);
    void limiter.run(1, b.task);
    await tick();
    expect(log).to.deep.equal(['start a', 'start b']);
  });

  it(`should hold a third task until a slot frees ${TestTypes.UNIT}`, async () => {
    const log: string[] = [];
    const limiter = new UserLimiter(2);
    const [a, b, c] = ['a', 'b', 'c'].map((n) => gate(log, n));
    void limiter.run(1, a.task);
    void limiter.run(1, b.task);
    const third = limiter.run(1, c.task);
    await tick();
    expect(log).to.deep.equal(['start a', 'start b']);

    a.finish();
    await tick();
    expect(log).to.deep.equal(['start a', 'start b', 'start c']);
    c.finish();
    expect(await third).to.equal('c');
  });

  it(`should start waiting tasks in the order they came ${TestTypes.UNIT}`, async () => {
    const log: string[] = [];
    const limiter = new UserLimiter(1);
    const [a, b, c] = ['a', 'b', 'c'].map((n) => gate(log, n));
    void limiter.run(1, a.task);
    void limiter.run(1, b.task);
    void limiter.run(1, c.task);
    a.finish();
    await tick();
    b.finish();
    await tick();
    expect(log).to.deep.equal(['start a', 'start b', 'start c']);
  });

  it(`should not hold one user's task for another user's ${TestTypes.UNIT}`, async () => {
    const log: string[] = [];
    const limiter = new UserLimiter(1);
    const a = gate(log, 'a');
    const b = gate(log, 'b');
    void limiter.run(1, a.task);
    void limiter.run(2, b.task);
    await tick();
    expect(log).to.deep.equal(['start a', 'start b']);
  });

  it(`should free the slot when a task fails ${TestTypes.UNIT}`, async () => {
    const limiter = new UserLimiter(1);
    await limiter.run(1, () => Promise.reject(new Error('boom'))).catch(() => {});
    expect(await limiter.run(1, () => Promise.resolve('next'))).to.equal('next');
  });
});
