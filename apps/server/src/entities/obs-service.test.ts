import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers } from 'sinon';
import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { ObsService, parseState } from './obs-service.js';

// Contract: ioredis 5.11.1 (PUBLISH replies the number of subscribers; PSUBSCRIBE emits
// ('pmessage', pattern, channel, message)). OBS protocol: Docs/Specs/contracts/obs.md (v1).

const JANE = 7;
const SAM = 8;

function state(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    v: 1,
    status: 'connected',
    computerName: 'STREAM-PC',
    currentScene: 'Race Cam',
    scenes: ['Race Cam', 'Pit Lane'],
    transitions: ['Cut', 'Fade'],
    currentTransition: 'Fade',
    transitionDurationMs: 300,
    ...overrides,
  });
}

describe('ObsService', () => {
  let clock: SinonFakeTimers;
  let cmd: {
    publish: ReturnType<typeof stub>;
    hgetall: ReturnType<typeof stub>;
    hset: ReturnType<typeof stub>;
    hdel: ReturnType<typeof stub>;
  };
  let sub: EventEmitter & { psubscribe: ReturnType<typeof stub> };
  let owners: Map<string, number>;
  let online: string[];
  let changes: number[];
  let service: ObsService;

  const emit = (channel: string, message: string) => sub.emit('pmessage', '*', channel, message);
  const report = (clientId = 'c1', overrides: Record<string, unknown> = {}) =>
    emit(`obs:state:${clientId}`, state(overrides));
  const published = () => JSON.parse(cmd.publish.firstCall.args[1] as string);

  /** Starts a switch and answers it as the client would. */
  async function switchAndAck(ack: Record<string, unknown>, from = 'c1') {
    const result = service.switchScene(JANE, { clientId: 'c1', scene: 'Pit Lane' });
    await clock.tickAsync(0);
    emit(`obs:ack:${from}`, JSON.stringify({ v: 1, id: published().id, ...ack }));
    await clock.tickAsync(5000);
    return result;
  }

  beforeEach(async () => {
    clock = useFakeTimers({ now: 1_000_000 });
    cmd = {
      publish: stub().resolves(1),
      hgetall: stub().resolves({}),
      hset: stub().resolves(1),
      hdel: stub().resolves(1),
    };
    sub = Object.assign(new EventEmitter(), { psubscribe: stub().resolves(2) });
    owners = new Map([
      ['c1', JANE],
      ['c2', SAM],
    ]);
    online = [];
    changes = [];
    service = new ObsService(
      cmd as unknown as Redis,
      sub as unknown as Redis,
      { warn() {} } as unknown as NamespacedLogger,
      {
        keyPrefix: 'hub',
        ownerOf: (id) => owners.get(id) ?? null,
        clientsOf: (user) => [...owners].flatMap(([id, o]) => (o === user ? [id] : [])),
        onlineIds: () => online,
        onChange: (user) => changes.push(user),
      },
    );
    await service.start();
  });

  afterEach(() => {
    service.stop();
    restore();
  });

  it(`should subscribe to every client's state and acks ${TestTypes.UNIT}`, () => {
    assert.calledOnceWithExactly(sub.psubscribe, 'obs:state:*', 'obs:ack:*');
  });

  it(`should show a user only their own clients ${TestTypes.UNIT}`, () => {
    report('c1');
    report('c2', { computerName: 'SAM-PC' });
    expect(service.viewFor(JANE).clients.map((c) => c.clientId)).to.deep.equal(['c1']);
    expect(service.viewFor(99).clients).to.deep.equal([]);
  });

  it(`should tell an offline client from one that sends no OBS state ${TestTypes.UNIT}`, () => {
    expect(service.viewFor(JANE).clients[0]).to.deep.include({ online: false, state: null });
    online = ['c1'];
    service.presenceChanged();
    expect(service.viewFor(JANE).clients[0]).to.deep.include({ online: true, state: null });
    expect(changes).to.deep.equal([JANE]);
  });

  it(`should tell the owner only when the state changes ${TestTypes.UNIT}`, () => {
    report();
    report();
    report('c1', { currentScene: 'Pit Lane' });
    expect(changes).to.deep.equal([JANE, JANE]);
  });

  it(`should tell both accounts when a client moves ${TestTypes.UNIT}`, () => {
    report();
    owners.set('c1', SAM);
    report();
    expect(changes).to.deep.equal([JANE, SAM, JANE]);
  });

  it(`should drop a state after 6 s of silence ${TestTypes.UNIT}`, async () => {
    report();
    await clock.tickAsync(5000);
    expect(service.viewFor(JANE).clients[0].state).to.not.equal(null);
    await clock.tickAsync(2000);
    expect(service.viewFor(JANE).clients[0].state).to.equal(null);
    expect(changes).to.deep.equal([JANE, JANE]);
  });

  it(`should ignore a malformed state ${TestTypes.UNIT}`, () => {
    for (const bad of [
      'nope',
      'null',
      state({ v: 2 }),
      state({ status: 'live' }),
      state({ scenes: 'x' }),
      state({ transitions: [1] }),
    ]) {
      expect(parseState(bad), bad).to.equal(null);
    }
  });

  it(`should publish to the client's own channel and report the ack ${TestTypes.UNIT}`, async () => {
    report();
    const result = await switchAndAck({ status: 'applied' });
    expect(cmd.publish.firstCall.args[0]).to.equal('obs:command:c1');
    expect(published()).to.include({ v: 1, scene: 'Pit Lane' });
    expect(published()).to.not.have.any.keys('transition', 'durationMs');
    expect(result).to.include({ outcome: 'applied', clientId: 'c1', scene: 'Pit Lane' });
    expect(service.viewFor(JANE).lastResult).to.deep.equal(result);
  });

  it(`should pass the transition and duration on ${TestTypes.UNIT}`, async () => {
    report();
    void service.switchScene(JANE, {
      clientId: 'c1',
      scene: 'Pit Lane',
      transition: 'Cut',
      durationMs: 500,
    });
    await clock.tickAsync(0);
    expect(published()).to.include({ transition: 'Cut', durationMs: 500 });
  });

  it(`should refuse another user's client without touching it ${TestTypes.UNIT}`, async () => {
    report('c2');
    const result = await service.switchScene(JANE, { clientId: 'c2', scene: 'Pit Lane' });
    expect(result).to.include({ outcome: 'invalid', id: null });
    expect(service.viewFor(JANE).lastResult).to.equal(null);
    expect(service.viewFor(SAM).lastResult).to.equal(null);
    assert.notCalled(cmd.publish);
  });

  const refusals: [string, Record<string, unknown> | null, Record<string, unknown>, string][] = [
    ['no state', null, {}, 'not_connected'],
    ['OBS control off', { status: 'disabled' }, {}, 'disabled'],
    ['OBS unreachable', { status: 'unreachable' }, {}, 'obs_unavailable'],
    ['an unknown scene', {}, { scene: 'Nope' }, 'invalid'],
    ['an unknown transition', {}, { transition: 'Nope' }, 'invalid'],
    ['too short a duration', {}, { durationMs: 10 }, 'invalid'],
    ['a fractional duration', {}, { durationMs: 100.5 }, 'invalid'],
  ];
  for (const [name, held, request, outcome] of refusals) {
    it(`should answer ${outcome} for ${name} and publish nothing ${TestTypes.UNIT}`, async () => {
      if (held) report('c1', held);
      const result = await service.switchScene(JANE, {
        clientId: 'c1',
        scene: 'Pit Lane',
        ...request,
      });
      expect(result.outcome).to.equal(outcome);
      assert.notCalled(cmd.publish);
    });
  }

  it(`should answer not_delivered when nothing is listening ${TestTypes.UNIT}`, async () => {
    report();
    cmd.publish.resolves(0);
    const result = await service.switchScene(JANE, { clientId: 'c1', scene: 'Pit Lane' });
    expect(result.outcome).to.equal('not_delivered');
  });

  it(`should time out on an ack from another client's channel ${TestTypes.UNIT}`, async () => {
    report();
    expect((await switchAndAck({ status: 'applied' }, 'c2')).outcome).to.equal('timeout');
  });

  const acks: [string, string][] = [
    ['Scene not found', 'rejected'],
    ['disabled', 'disabled'],
    ['unreachable', 'obs_unavailable'],
  ];
  for (const [reason, outcome] of acks) {
    it(`should read a rejection for "${reason}" as ${outcome} ${TestTypes.UNIT}`, async () => {
      report();
      expect(await switchAndAck({ status: 'rejected', reason })).to.include({ outcome, reason });
    });
  }

  describe('remembered setups', () => {
    const setup = {
      computerName: 'STREAM-PC',
      scenes: ['Race Cam', 'Pit Lane'],
      transitions: ['Cut', 'Fade'],
    };
    const setupOf = (user = JANE) => service.viewFor(user).clients[0].setup;
    const goQuiet = () => clock.tickAsync(10_000);

    it('keeps the setup of a client that has gone away', async () => {
      report();
      await goQuiet();

      expect(service.viewFor(JANE).clients[0]).to.deep.include({ state: null, setup });
      assert.calledOnceWithExactly(
        cmd.hset,
        'hub:obs-setups',
        'c1',
        JSON.stringify({ ownerId: JANE, setup }),
      );
    });

    it('keeps the last lists while OBS cannot be reached', () => {
      report();
      report('c1', { status: 'unreachable', scenes: [], transitions: [], currentScene: null });

      expect(setupOf()).to.deep.equal(setup);
      assert.calledOnce(cmd.hset);
    });

    it('is configured with empty lists when OBS was never reached', () => {
      report('c1', { status: 'unreachable', scenes: [], transitions: [] });

      expect(setupOf()).to.deep.equal({ ...setup, scenes: [], transitions: [] });
    });

    it('forgets the setup when OBS control is turned off', () => {
      report();
      report('c1', { status: 'disabled', scenes: [], transitions: [] });

      expect(setupOf()).to.equal(null);
      assert.calledOnceWithExactly(cmd.hdel, 'hub:obs-setups', 'c1');
    });

    it('never shows it to an account the client moved to', async () => {
      report();
      await goQuiet();
      owners.set('c1', SAM);

      expect(service.viewFor(SAM).clients.find((c) => c.clientId === 'c1')?.setup).to.equal(null);
    });

    it('loads what was saved before a restart, skipping what it cannot read', async () => {
      cmd.hgetall.resolves({ c1: JSON.stringify({ ownerId: JANE, setup }), c2: '{"ownerId":8}' });
      await service.start();

      expect(setupOf()).to.deep.equal(setup);
      expect(setupOf(SAM)).to.equal(null);
    });
  });
});
