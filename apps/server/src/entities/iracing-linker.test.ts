import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { IracingLinker } from './iracing-linker.js';
import { LEGACY_CLIENT } from './session-router.js';

const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';

// A live session event as the Tauri client publishes it (packages/types SessionEventPayload v1.2).
function event(over: Partial<SessionEvent> = {}): SessionEvent {
  return {
    active: true,
    ts: 1_000,
    client_id: CLIENT,
    track_name: 'limerock',
    player_car_name: 'Mazda MX-5',
    player_car_idx: 0,
    session_type: 'Race',
    wall_clock_time: '12:00',
    player_user_id: 1000,
    drivers: [
      { car_idx: 0, user_name: 'Jane Doe', user_id: 1000 },
      { car_idx: 1, user_name: 'John Smith', user_id: 2000 },
    ],
    ...over,
  } as SessionEvent;
}

describe('IracingLinker', () => {
  let ownerOf: SinonStub;
  let noteIracing: SinonStub;
  let logger: { info: SinonStub; warn: SinonStub };
  let linker: IracingLinker;

  beforeEach(() => {
    ownerOf = stub().returns(7);
    noteIracing = stub().resolves('linked');
    logger = { info: stub(), warn: stub() };
    linker = new IracingLinker({ ownerOf }, { noteIracing }, logger as unknown as NamespacedLogger);
  });

  afterEach(() => restore());

  it(`should note the player's account and name for the client's user ${TestTypes.ORCHESTRATION}`, async () => {
    await linker.seen(CLIENT, event());
    assert.calledOnceWithExactly(ownerOf, CLIENT);
    assert.calledOnceWithExactly(noteIracing, 7, '1000', 'Jane Doe');
  });

  it(`should note the account without a name when the player is not in the driver list ${TestTypes.ORCHESTRATION}`, async () => {
    await linker.seen(CLIENT, event({ drivers: [] }));
    assert.calledOnceWithExactly(noteIracing, 7, '1000', null);
  });

  it(`should note the account without a name when the event has no driver list ${TestTypes.ORCHESTRATION}`, async () => {
    await linker.seen(CLIENT, event({ drivers: undefined }));
    assert.calledOnceWithExactly(noteIracing, 7, '1000', null);
  });

  const skips: [string, string, Partial<SessionEvent>][] = [
    ['an inactive event', CLIENT, { active: false }],
    ['a replay client', `replay-${CLIENT}`, {}],
    ['the legacy client', LEGACY_CLIENT, {}],
    ['an event without a player id', CLIENT, { player_user_id: undefined }],
    ['a player id of zero', CLIENT, { player_user_id: 0 }],
    ['a negative player id', CLIENT, { player_user_id: -1 }],
    ['a fractional player id', CLIENT, { player_user_id: 1.5 }],
  ];
  for (const [what, clientId, over] of skips) {
    it(`should ignore ${what} ${TestTypes.ORCHESTRATION}`, async () => {
      await linker.seen(clientId, event(over));
      assert.notCalled(noteIracing);
    });
  }

  it(`should ignore a client registered to nobody ${TestTypes.ORCHESTRATION}`, async () => {
    ownerOf.returns(null);
    await linker.seen(CLIENT, event());
    assert.notCalled(noteIracing);
  });

  it(`should handle a repeated sighting once ${TestTypes.ORCHESTRATION}`, async () => {
    await linker.seen(CLIENT, event());
    await linker.seen(CLIENT, event());
    assert.calledOnce(noteIracing);
  });

  it(`should handle a new account on the same client ${TestTypes.ORCHESTRATION}`, async () => {
    await linker.seen(CLIENT, event());
    await linker.seen(CLIENT, event({ player_user_id: 2000 }));
    assert.calledTwice(noteIracing);
    assert.calledWithExactly(noteIracing.secondCall, 7, '2000', 'John Smith');
  });

  it(`should handle the same account again once the client moves to another user ${TestTypes.ORCHESTRATION}`, async () => {
    await linker.seen(CLIENT, event());
    ownerOf.returns(9);
    await linker.seen(CLIENT, event());
    assert.calledWithExactly(noteIracing.secondCall, 9, '1000', 'Jane Doe');
  });

  it(`should let the live session follow a new link ${TestTypes.ORCHESTRATION}`, async () => {
    const onIracingChange = stub().resolves();
    const watched = new IracingLinker(
      { ownerOf },
      { noteIracing },
      logger as unknown as NamespacedLogger,
      {
        onIracingChange,
      },
    );

    await watched.seen(CLIENT, event());

    assert.calledOnceWithExactly(onIracingChange, 7, null, '1000');
  });

  it(`should not touch the live session when the sighting did not link ${TestTypes.ORCHESTRATION}`, async () => {
    noteIracing.resolves('different');
    const onIracingChange = stub().resolves();
    const watched = new IracingLinker(
      { ownerOf },
      { noteIracing },
      logger as unknown as NamespacedLogger,
      {
        onIracingChange,
      },
    );

    await watched.seen(CLIENT, event());

    assert.notCalled(onIracingChange);
  });

  it(`should log the outcome ${TestTypes.ORCHESTRATION}`, async () => {
    noteIracing.resolves('taken');
    await linker.seen(CLIENT, event());
    assert.calledOnceWithExactly(logger.info, 'iRacing account seen', {
      clientId: CLIENT,
      userId: 7,
      iracingId: '1000',
      outcome: 'taken',
    });
  });

  it(`should resolve and log when the database fails ${TestTypes.ORCHESTRATION}`, async () => {
    noteIracing.rejects(new Error('ECONNREFUSED'));
    await linker.seen(CLIENT, event());
    assert.calledOnce(logger.warn);
  });

  it(`should retry the sighting on the next event after a failure ${TestTypes.ORCHESTRATION}`, async () => {
    noteIracing.onFirstCall().rejects(new Error('ECONNREFUSED')).onSecondCall().resolves('linked');
    await linker.seen(CLIENT, event());
    await linker.seen(CLIENT, event());
    assert.calledTwice(noteIracing);
  });

  it(`should keep sightings of different clients apart ${TestTypes.ORCHESTRATION}`, async () => {
    const other = '0b9e8d7c-6a5b-4c3d-8e2f-9a8b7c6d5e4f';
    await linker.seen(CLIENT, event());
    await linker.seen(other, event({ client_id: other }));
    expect(noteIracing.callCount).to.equal(2);
  });
});
