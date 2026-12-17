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
    restore: stub().resolves(),
    end: stub(),
    lastEntryAt: Date.now(),
    handlerMs: 0,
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
  let logger: { warn: SinonStub; info: SinonStub };
  let registry: SessionRegistry;

  beforeEach(() => {
    made = [];
    specs = [];
    logger = { warn: stub(), info: stub() };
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
    const identity = (base: string) => ({ base, sessionNum: 0, key: `${base}:0`, clientId: `rig-${base}`, savedAt: 1 });
    let loadIdentities: SinonStub;

    function withCheckpoints(maxLive = 10) {
      loadIdentities = stub().resolves([identity('601'), identity('602')]);
      registry = new SessionRegistry({
        create: (base) => {
          const fake = fakeContext(base);
          made.push(fake);
          return fake.context;
        },
        logger: logger as unknown as NamespacedLogger,
        checkpoints: { loadIdentities },
        maxLive,
      });
    }

    it(`should open and restore a context for every checkpointed session ${TestTypes.ORCHESTRATION}`, async () => {
      withCheckpoints();

      await registry.recover();

      expect(made.map((m) => m.context.base)).to.deep.equal(['601', '602']);
      assert.calledOnceWithExactly(made[0].context.restore as SinonStub, identity('601'));
      assert.calledOnceWithExactly(made[1].context.restore as SinonStub, identity('602'));
    });

    it(`should restore no more sessions than the cap ${TestTypes.ORCHESTRATION}`, async () => {
      withCheckpoints(1);

      await registry.recover();

      expect(made.map((m) => m.context.base)).to.deep.equal(['601']);
    });

    it(`should log and start clean when the checkpoints cannot be read ${TestTypes.ORCHESTRATION}`, async () => {
      withCheckpoints();
      loadIdentities.rejects(new Error('ECONNREFUSED'));

      await registry.recover();

      expect(registry.all()).to.deep.equal([]);
      assert.calledOnce(logger.warn);
    });
  });

  describe('closing ended and idle sessions', () => {
    it(`should close a context whose session ended without another starting ${TestTypes.ORCHESTRATION}`, () => {
      registry.open('601');
      (made[0].context as { key: string | null }).key = null;

      made[0].transition({ ended: '601:0', started: null });

      expect(registry.all()).to.deep.equal([]);
    });

    it(`should keep a context whose session moved to its next key ${TestTypes.ORCHESTRATION}`, () => {
      specs = [['601:1', null]];
      registry.open('601');

      made[0].transition({ ended: '601:0', started: '601:1' });

      expect(registry.all()).to.have.length(1);
    });

    it(`should end a session that has had no entry for the idle time ${TestTypes.ORCHESTRATION}`, () => {
      specs = [['601:0', null], ['602:0', null]];
      registry.open('601');
      registry.open('602');
      const now = Date.now();
      made[0].context.lastEntryAt = now - 60_000;
      made[1].context.lastEntryAt = now;

      registry.closeIdle(50_000);

      assert.calledOnce(made[0].context.end as SinonStub);
      assert.notCalled(made[1].context.end as SinonStub);
    });

    it(`should close an idle context with no session at once ${TestTypes.ORCHESTRATION}`, () => {
      registry.open('601');
      made[0].context.lastEntryAt = 0;

      registry.closeIdle(1);

      expect(registry.all()).to.deep.equal([]);
    });
  });

  describe('the cap and stats', () => {
    it(`should be full once the cap is reached ${TestTypes.UNIT}`, () => {
      registry = new SessionRegistry({
        create: (base) => fakeContext(base).context,
        logger: logger as unknown as NamespacedLogger,
        maxLive: 1,
      });
      expect(registry.full).to.equal(false);
      registry.open('601');
      expect(registry.full).to.equal(true);
    });

    it(`should report each session's handling time ${TestTypes.UNIT}`, () => {
      specs = [['601:0', null]];
      registry.open('601');
      made[0].context.handlerMs = 12.4;

      expect(registry.stats()).to.deep.include({
        live: 1,
        open: 1,
        eventLoopP99Ms: null,
        contexts: [{ key: '601:0', base: '601', handlerMs: 12 }],
      });
    });
  });
});
