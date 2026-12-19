import { expect } from 'chai';
import { assert, stub, type SinonStub } from 'sinon';
import type { Application } from 'express';
import { TestTypes } from '../test/helpers/test-types.js';
import { DatabaseConfigSchema, ExploreConfigSchema } from './types/config.js';
import type { PersistRecord } from './types/persist-records.js';
import { setupExplore } from './explore.js';

describe('setupExplore', () => {
  let app: Application;
  let written: ((batch: readonly PersistRecord[]) => void) | undefined;
  let unsubscribe: SinonStub;
  let publish: SinonStub;

  beforeEach(() => {
    unsubscribe = stub();
    publish = stub();
    const sections: Record<string, unknown> = {
      database: DatabaseConfigSchema.parse({
        url: 'postgres://localhost:5432',
        name: 'd',
        username: 'u',
        password: 'p',
      }),
      explore: ExploreConfigSchema.parse(undefined),
    };
    app = {
      config: { getSection: (name: string) => sections[name] },
      logger: { createChildLogger: () => ({ info() {}, warn() {}, error() {}, debug() {} }) },
      persistence: {
        onWritten: (listener: (batch: readonly PersistRecord[]) => void) => {
          written = listener;
          return unsubscribe;
        },
      },
      channels: { publish, subscriberCount: stub().returns(1) },
      sessions: { get: (key: string) => (key === 'live:0' ? {} : null) },
    } as unknown as Application;
  });

  afterEach(async () => {
    await app.explore?.stop();
  });

  it(`should tell a live session's explore room once a batch of its laps is written ${TestTypes.ORCHESTRATION}`, () => {
    setupExplore(app);

    written!([{ kind: 'lap', record: { sessionKey: 'live:0' } } as unknown as PersistRecord]);

    assert.calledOnce(publish);
    expect(publish.firstCall.args[0]).to.equal('explore:live:0');
    expect(publish.firstCall.args[1]).to.deep.include({ type: 'explore:changed' });
  });

  it(`should stop listening to the queue when the service stops ${TestTypes.ORCHESTRATION}`, async () => {
    setupExplore(app);

    await app.explore.stop();

    assert.calledOnce(unsubscribe);
  });
});
