import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { ClientLastSeen } from './client-last-seen.js';

const AT = Date.UTC(2026, 11, 18, 21, 0, 0);

describe('ClientLastSeen', () => {
  let touchLastSeen: SinonStub;
  let logger: { warn: SinonStub; info: SinonStub; error: SinonStub; debug: SinonStub };
  let clock: SinonFakeTimers;

  const create = () =>
    new ClientLastSeen({ touchLastSeen }, logger as unknown as NamespacedLogger, {
      flushMs: 60_000,
    });

  beforeEach(() => {
    clock = useFakeTimers({ now: AT });
    touchLastSeen = stub().resolves();
    logger = { warn: stub(), info: stub(), error: stub(), debug: stub() };
  });

  afterEach(() => {
    clock.restore();
    restore();
  });

  it(`should write nothing when nothing was seen ${TestTypes.ORCHESTRATION}`, async () => {
    await create().flush();

    assert.notCalled(touchLastSeen);
  });

  it(`should write each client once per flush, at its newest sighting ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.seen(['a', 'b'], AT);
    lastSeen.seen(['a', 'b'], AT + 1000);

    await lastSeen.flush();

    assert.calledOnceWithExactly(touchLastSeen, ['a', 'b'], new Date(AT + 1000));
  });

  it(`should group clients seen at different times by time ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.seen(['a', 'b'], AT);
    lastSeen.seen(['a'], AT + 1000);

    await lastSeen.flush();

    expect(touchLastSeen.getCalls().map((c) => c.args)).to.deep.equal([
      [['a'], new Date(AT + 1000)],
      [['b'], new Date(AT)],
    ]);
  });

  it(`should not write a client again until it is seen again ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.seen(['a'], AT);
    await lastSeen.flush();

    await lastSeen.flush();

    assert.calledOnce(touchLastSeen);
  });

  it(`should keep the sightings for the next flush when a write fails ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.seen(['a'], AT);
    touchLastSeen.onFirstCall().rejects(new Error('connect ECONNREFUSED'));

    await lastSeen.flush();
    await lastSeen.flush();

    assert.calledTwice(touchLastSeen);
    assert.calledWithExactly(touchLastSeen.secondCall, ['a'], new Date(AT));
  });

  it(`should log a failed write ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.seen(['a'], AT);
    touchLastSeen.rejects(new Error('connect ECONNREFUSED'));

    await lastSeen.flush();

    assert.calledOnceWithExactly(logger.warn, 'Recording when clients were last seen failed', {
      clients: 1,
      error: 'Error: connect ECONNREFUSED',
    });
  });

  it(`should keep a newer sighting made while a failing write ran ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.seen(['a'], AT);
    touchLastSeen.onFirstCall().callsFake(async () => {
      lastSeen.seen(['a'], AT + 5000);
      throw new Error('down');
    });

    await lastSeen.flush();
    await lastSeen.flush();

    assert.calledWithExactly(touchLastSeen.secondCall, ['a'], new Date(AT + 5000));
  });

  it(`should flush on its timer once started ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.start();
    lastSeen.seen(['a'], AT);

    await clock.tickAsync(59_999);
    assert.notCalled(touchLastSeen);
    await clock.tickAsync(1);

    assert.calledOnce(touchLastSeen);
  });

  it(`should write what is left when stopped, and flush no more ${TestTypes.ORCHESTRATION}`, async () => {
    const lastSeen = create();
    lastSeen.start();
    lastSeen.seen(['a'], AT);

    await lastSeen.stop();
    lastSeen.seen(['b'], AT);
    await clock.tickAsync(120_000);

    assert.calledOnceWithExactly(touchLastSeen, ['a'], new Date(AT));
  });
});
