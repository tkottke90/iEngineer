import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { SessionContext } from './session-context.js';
import { SessionRegistry } from './session-registry.js';

/** A context whose listeners the test can fire. */
function fakeContext(base: string | null, key: string | null = null, driving: string | null = null) {
  const changes: Array<(reason: string) => void> = [];
  const transitions: Array<(t: unknown) => void> = [];
  const accepted: Array<() => void> = [];
  const context = {
    base,
    key,
    drivingClient: () => driving,
    pipeline: {
      onChange: (l: (reason: string) => void) => (changes.push(l), () => void changes.splice(changes.indexOf(l), 1)),
      onTransition: (l: (t: unknown) => void) => (transitions.push(l), () => undefined),
      recover: stub().resolves(),
    },
    onAcceptedChange: (l: () => void) => (accepted.push(l), () => undefined),
    close: stub(),
  };
  return {
    context: context as unknown as SessionContext & { close: SinonStub; pipeline: { recover: SinonStub } },
    change: (reason: string) => changes.forEach((l) => l(reason)),
    transition: (t: unknown) => transitions.forEach((l) => l(t)),
    accept: () => accepted.forEach((l) => l()),
    listeners: () => changes.length,
  };
}

describe('SessionRegistry', () => {
  let made: ReturnType<typeof fakeContext>[];
  let specs: Array<[string | null, string | null]>;
  let logger: { warn: SinonStub };
  let registry: SessionRegistry;

  beforeEach(() => {
    made = [];
    specs = [];
    logger = { warn: stub() };
    registry = new SessionRegistry({
      create: (base) => {
        const [key, driving] = specs.shift() ?? [null, null];
        const fake = fakeContext(base, key, driving);
        made.push(fake);
        return fake.context;
      },
      logger: logger as unknown as NamespacedLogger,
    });
  });

  afterEach(() => restore());

  describe('lookups', () => {
    beforeEach(() => {
      specs = [
        ['601:0', 'rig-a'],
        ['602:0', 'rig-b'],
        [null, null],
      ];
      registry.open('601');
      registry.open('602');
      registry.open('603');
    });

    it(`should find a context by its session key ${TestTypes.UNIT}`, () => {
      expect(registry.get('602:0')).to.equal(made[1].context);
    });

    it(`should find nothing for a key no context has ${TestTypes.UNIT}`, () => {
      expect(registry.get('999:0')).to.equal(null);
    });

    it(`should list the live sessions oldest first, leaving out a context without a key ${TestTypes.UNIT}`, () => {
      expect(registry.list()).to.deep.equal([made[0].context, made[1].context]);
    });

    it(`should find the context a client drives ${TestTypes.UNIT}`, () => {
      expect(registry.ofClient('rig-b')).to.equal(made[1].context);
    });

    it(`should give the oldest context ${TestTypes.UNIT}`, () => {
      expect(registry.oldest()).to.equal(made[0].context);
    });
  });

  describe('listeners', () => {
    it(`should hear every context's changes with the context ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      registry.onChange(listener);
      registry.open('601');

      made[0].change('lap');

      assert.calledOnceWithExactly(listener, 'lap', made[0].context);
    });

    it(`should hear a context's transitions ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      registry.onTransition(listener);
      registry.open('601');
      const t = { started: '601:0', ended: null };

      made[0].transition(t);

      assert.calledOnceWithExactly(listener, t, made[0].context);
    });

    it(`should hear a change of driving client ${TestTypes.ORCHESTRATION}`, () => {
      const listener = stub();
      registry.onAcceptedChange(listener);
      registry.open('601');

      made[0].accept();

      assert.calledOnceWithExactly(listener, made[0].context);
    });

    it(`should tell opened and closed listeners ${TestTypes.ORCHESTRATION}`, () => {
      const opened = stub();
      const closed = stub();
      registry.onOpened(opened);
      registry.onClosed(closed);

      const context = registry.open('601');
      registry.close(context);

      assert.calledOnceWithExactly(opened, context);
      assert.calledOnceWithExactly(closed, context);
    });

    it(`should log a failing listener and still tell the others ${TestTypes.ORCHESTRATION}`, () => {
      const other = stub();
      registry.onChange(() => {
        throw new Error('boom');
      });
      registry.onChange(other);
      registry.open('601');

      made[0].change('lap');

      assert.calledOnce(other);
      assert.calledOnce(logger.warn);
    });
  });

  describe('#close', () => {
    it(`should forget the context, unwire it and close it ${TestTypes.ORCHESTRATION}`, () => {
      const context = registry.open('601');

      registry.close(context);

      expect(registry.all()).to.deep.equal([]);
      expect(made[0].listeners()).to.equal(0);
      assert.calledOnce(made[0].context.close);
    });

    it(`should do nothing for a context it does not hold ${TestTypes.ORCHESTRATION}`, () => {
      const closed = stub();
      registry.onClosed(closed);

      registry.close(fakeContext('x').context);

      assert.notCalled(closed);
    });
  });

  describe('#recover', () => {
    it(`should recover every context ${TestTypes.ORCHESTRATION}`, async () => {
      registry.open('601');
      registry.open('602');

      await registry.recover();

      assert.calledOnce(made[0].context.pipeline.recover);
      assert.calledOnce(made[1].context.pipeline.recover);
    });
  });
});
