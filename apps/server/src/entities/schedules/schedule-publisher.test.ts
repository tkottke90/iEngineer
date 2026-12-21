import { expect } from 'chai';
import { stub, useFakeTimers, type SinonFakeTimers } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { createSchedulePublisher } from './schedule-publisher.js';

describe('createSchedulePublisher', () => {
  let clock: SinonFakeTimers;

  beforeEach(() => {
    clock = useFakeTimers(new Date('2026-12-19T12:00:00Z'));
  });

  afterEach(() => clock.restore());

  it(`should send the first change at once ${TestTypes.UNIT}`, () => {
    const send = stub();
    createSchedulePublisher(send).notify(4, '10');
    expect(send.args).to.deep.equal([[4, '10']]);
  });

  it(`should merge a burst into one more push carrying the last change ${TestTypes.UNIT}`, () => {
    const send = stub();
    const publisher = createSchedulePublisher(send);
    publisher.notify(4, '10');
    publisher.notify(4, '11');
    publisher.notify(4, '12');
    expect(send.callCount).to.equal(1);
    clock.tick(250);
    expect(send.args).to.deep.equal([
      [4, '10'],
      [4, '12'],
    ]);
  });

  it(`should keep schedules apart, and send a deletion as null ${TestTypes.UNIT}`, () => {
    const send = stub();
    const publisher = createSchedulePublisher(send);
    publisher.notify(4, '10');
    publisher.notify(5, null);
    expect(send.args).to.deep.equal([
      [4, '10'],
      [5, null],
    ]);
  });

  it(`should send nothing after stop ${TestTypes.UNIT}`, () => {
    const send = stub();
    const publisher = createSchedulePublisher(send);
    publisher.notify(4, '10');
    publisher.notify(4, '11');
    publisher.stop();
    clock.tick(1000);
    expect(send.callCount).to.equal(1);
  });
});
