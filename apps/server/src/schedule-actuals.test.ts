import { expect } from 'chai';
import type { Application } from 'express';
import { restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import { TestTypes } from '../test/helpers/test-types.js';
import { setupScheduleActuals } from './schedule-actuals.js';
import type { PersistRecord } from './types/persist-records.js';

describe('setupScheduleActuals', () => {
  let publish: SinonStub;
  let written: (batch: readonly PersistRecord[]) => void;
  let published: (event: { type: string; sessionId: string; carIdx?: number | null }) => void;
  let sessionType: string;
  let clock: SinonFakeTimers;

  const stint = (sessionKey: string, carIdx: number) =>
    ({ kind: 'stint', sessionKey, carIdx }) as unknown as PersistRecord;
  const pushed = () => publish.args.map(([room, event]) => [room, event.type]);

  beforeEach(() => {
    clock = useFakeTimers({ now: 1_000_000 });
    publish = stub();
    sessionType = 'Race';
    const app = {
      config: { getSection: () => ({ url: 'postgres://localhost:5432', name: 'x' }) },
      schedules: {},
      dao: { schedules: {} },
      logger: { createChildLogger: () => ({ warn: stub() }) },
      channels: { publish },
      sessions: {
        get: () => ({ telemetry: { sessionInfo: { session_type: sessionType } } }),
      },
      scheduleLinks: {
        linkedOn: (base: string) =>
          base === '9001'
            ? [
                { id: 4, carIdx: 7 },
                { id: 5, carIdx: 12 },
              ]
            : [],
      },
      persistence: { onWritten: (l: typeof written) => (written = l) },
      raceEvents: { onPublish: (l: typeof published) => (published = l) },
    } as unknown as Application;
    setupScheduleActuals(app);
  });

  afterEach(() => {
    clock.restore();
    restore();
  });

  it(`should tell the schedule whose Race session and car a write is for ${TestTypes.ORCHESTRATION}`, () => {
    written([stint('9001:2', 7), stint('9001:2', 3), stint('8000:0', 7)]);
    expect(pushed()).to.deep.equal([['schedule:4', 'schedule:update']]);
    expect(publish.firstCall.args[1].details).to.deep.equal({ id: 4, kind: 'actuals' });
  });

  it(`should tell it at most every 5 s for writes, at once for a stop ${TestTypes.ORCHESTRATION}`, () => {
    written([stint('9001:2', 7)]);
    written([stint('9001:2', 7)]);
    expect(publish.callCount).to.equal(1);
    published({ type: 'hero:pit_entry', sessionId: '9001:2', carIdx: 7 });
    expect(publish.callCount).to.equal(2);
    clock.tick(5_000);
    expect(publish.callCount).to.equal(3);
  });

  it(`should ignore practice and qualifying, and unrelated events ${TestTypes.ORCHESTRATION}`, () => {
    published({ type: 'hero:position_change', sessionId: '9001:2', carIdx: 7 });
    sessionType = 'Practice';
    written([stint('9001:0', 7)]);
    published({ type: 'hero:tow', sessionId: '9001:0', carIdx: 7 });
    expect(publish.called).to.equal(false);
  });
});
