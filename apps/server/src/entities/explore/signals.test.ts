import { expect } from 'chai';
import { assert, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { PersistRecord } from '../../types/persist-records.js';
import { ExploreSignals, writtenKinds } from './signals.js';

const lap = (sessionKey: string) =>
  ({ kind: 'lap', record: { sessionKey } }) as unknown as PersistRecord;
const pit = (sessionKey: string) =>
  ({ kind: 'pit_stop', record: { sessionKey } }) as unknown as PersistRecord;
const stint = (sessionKey: string) => ({ kind: 'stint', sessionKey }) as unknown as PersistRecord;
const occupancy = (sessionKey: string) =>
  ({ kind: 'occupancy', sessionKey }) as unknown as PersistRecord;
const carSample = (sessionKey: string) =>
  ({ kind: 'car_sample', sample: { sessionKey } }) as unknown as PersistRecord;
const sample = (sessionKey: string) =>
  ({ kind: 'sample', sample: { sessionKey } }) as unknown as PersistRecord;
const end = (sessionKey: string) =>
  ({ kind: 'session_end', sessionKey, endedAt: 1 }) as PersistRecord;
const event = (sessionKey: string) =>
  ({ kind: 'race_event', sessionKey }) as unknown as PersistRecord;

describe('writtenKinds', () => {
  it(`should give each session the kinds of rows a batch wrote for it ${TestTypes.UNIT}`, () => {
    const { kinds, ended } = writtenKinds([
      lap('a'),
      pit('a'),
      stint('b'),
      occupancy('b'),
      carSample('a'),
      sample('b'),
    ]);
    expect(kinds).to.deep.equal(
      new Map([
        ['a', new Set(['laps', 'pit_stops', 'car_samples'])],
        ['b', new Set(['stints', 'occupancy', 'telemetry_samples'])],
      ]),
    );
    expect(ended).to.deep.equal(new Set());
  });

  it(`should name the sessions a batch ended ${TestTypes.UNIT}`, () => {
    expect(writtenKinds([end('a')]).ended).to.deep.equal(new Set(['a']));
  });

  it(`should leave out the records no live result reads ${TestTypes.UNIT}`, () => {
    expect(writtenKinds([event('a')]).kinds.size).to.equal(0);
  });
});

describe('ExploreSignals', () => {
  let clock: SinonFakeTimers;
  let publish: SinonStub;
  let subscribers: SinonStub;
  let signals: ExploreSignals;

  beforeEach(() => {
    clock = useFakeTimers({ now: 1_000_000 });
    publish = stub();
    subscribers = stub().returns(1);
    signals = new ExploreSignals({ publish, subscribers }, 2_000);
  });

  afterEach(() => {
    signals.stop();
    clock.restore();
  });

  const changed = (sessionKey: string, versions: Record<string, number>) => ({
    type: 'explore:changed',
    details: { sessionKey, versions },
  });
  const zero = {
    laps: 0,
    stints: 0,
    pit_stops: 0,
    occupancy: 0,
    car_samples: 0,
    telemetry_samples: 0,
  };

  it(`should count a session's batches per kind ${TestTypes.UNIT}`, () => {
    signals.onWritten([lap('a'), lap('a'), carSample('a')]);
    signals.onWritten([lap('a')]);

    expect(signals.versionsOf('a')).to.deep.equal({ ...zero, laps: 2, car_samples: 1 });
    expect(signals.versionsOf('b')).to.equal(undefined);
  });

  it(`should tell the session's room at once of its first change ${TestTypes.ORCHESTRATION}`, () => {
    signals.onWritten([lap('a')]);

    assert.calledOnceWithExactly(publish, 'a', changed('a', { ...zero, laps: 1 }));
  });

  it(`should merge the changes after it to one signal at most every 2 s, the last always sent ${TestTypes.ORCHESTRATION}`, () => {
    signals.onWritten([lap('a')]);
    clock.tick(500);
    signals.onWritten([carSample('a')]);
    clock.tick(500);
    signals.onWritten([lap('a')]);
    assert.calledOnce(publish);

    clock.tick(1_000);

    assert.calledTwice(publish);
    assert.calledWithExactly(
      publish.secondCall,
      'a',
      changed('a', { ...zero, laps: 2, car_samples: 1 }),
    );
  });

  it(`should signal each session on its own ${TestTypes.ORCHESTRATION}`, () => {
    signals.onWritten([lap('a'), lap('b')]);

    expect(publish.args.map((a) => a[0])).to.deep.equal(['a', 'b']);
  });

  it(`should send nothing to an empty room but still move its versions ${TestTypes.ORCHESTRATION}`, () => {
    subscribers.returns(0);
    signals.onWritten([lap('a')]);

    assert.notCalled(publish);
    expect(signals.versionsOf('a')?.laps).to.equal(1);
  });

  it(`should move every kind and tell the room at once when the session ends ${TestTypes.ORCHESTRATION}`, () => {
    signals.onWritten([lap('a')]);
    clock.tick(100);
    signals.onWritten([stint('a'), end('a')]);

    assert.calledTwice(publish);
    assert.calledWithExactly(
      publish.secondCall,
      'a',
      changed('a', {
        laps: 2,
        stints: 2,
        pit_stops: 1,
        occupancy: 1,
        car_samples: 1,
        telemetry_samples: 1,
      }),
    );
  });

  it(`should forget an ended session after 10 minutes ${TestTypes.UNIT}`, () => {
    signals.onWritten([end('a')]);
    clock.tick(10 * 60_000 + 1);
    signals.onWritten([lap('b')]);

    expect(signals.versionsOf('a')).to.equal(undefined);
    expect(signals.versionsOf('b')).to.not.equal(undefined);
  });
});
