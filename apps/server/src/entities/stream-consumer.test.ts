import { expect } from 'chai';
import { ReplyError } from 'ioredis';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { RedisService } from './redis-service.js';
import {
  STREAMS,
  StreamConsumer,
  type StreamConsumerOptions,
  type StreamHandlers,
} from './stream-consumer.js';

const PREFIX = 'test';
const CONSUMER = 'server-test-1';
const NOW = 1_765_500_000_000;

const LIVE = STREAMS.live;
const SESSION = STREAMS.session;
const SESSION_EVENT = STREAMS.sessionEvent;
const CONNECTION_EVENT = STREAMS.connectionEvent;

const GROUPS = {
  live: `${PREFIX}:live-processor`,
  session: `${PREFIX}:session-processor`,
  sessionEvent: `${PREFIX}:session-event-processor`,
  connectionEvent: `${PREFIX}:connection-event-processor`,
} as const;

type StreamName = keyof StreamHandlers;
type RawEntry = [string, string[] | null];

interface FakeCommand {
  xgroup: SinonStub;
  xautoclaim: SinonStub;
  xreadgroup: SinonStub;
  xrevrange: SinonStub;
  xack: SinonStub;
}

interface FakeLoopConn {
  xreadgroup: SinonStub;
  disconnect: SinonStub;
}

/** A stream id `ageMs` before NOW, the way Redis builds ids: `<unix ms>-<seq>`. */
function idAgo(ageMs: number, seq = 0): string {
  return `${NOW - ageMs}-${seq}`;
}

/** An event-stream entry as ioredis returns it: one `payload` field holding JSON. */
function eventEntry(id: string, payload: Record<string, unknown>): RawEntry {
  return [id, ['payload', JSON.stringify(payload)]];
}

function connectionEntry(id: string, clientId: string): RawEntry {
  return eventEntry(id, { status: 'Connected', ts: NOW, client_id: clientId });
}

/** An XREADGROUP reply: `[[streamKey, [[id, fields], ...]]]`. */
function readReply(stream: string, entries: RawEntry[]) {
  return [[stream, entries]];
}

/** Lets the read loops take a turn: each fake blocking read resolves on the next macrotask. */
async function settle(rounds = 5) {
  for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** XREADGROUP BLOCK with nothing new: Redis answers nil once the block times out. */
function blockedRead() {
  return new Promise<null>((resolve) => setImmediate(() => resolve(null)));
}

function createCommand(): FakeCommand {
  return {
    xgroup: stub().resolves('OK'),
    // JUSTID reply: [nextCursor, claimedIds, deletedIds]
    xautoclaim: stub().resolves(['0-0', [], []]),
    // Reading the own pending list with an explicit id returns the stream with no entries once it is drained.
    xreadgroup: stub().callsFake(async (...args: unknown[]) =>
      readReply(args[args.length - 2] as string, []),
    ),
    xrevrange: stub().resolves([]),
    xack: stub().resolves(1),
  };
}

function createLoopConn(): FakeLoopConn {
  return { xreadgroup: stub().callsFake(blockedRead), disconnect: stub() };
}

function createHandlers(): Record<StreamName, SinonStub> {
  return { live: stub(), session: stub(), sessionEvent: stub(), connectionEvent: stub() };
}

function createLogger() {
  return {
    info: stub(),
    warn: stub(),
    error: stub(),
    debug: stub(),
  } as unknown as NamespacedLogger;
}

/** The command connection's own-pending XREADGROUP for a stream, from `after`. */
function pendingRead(stream: string, group: string, after: string) {
  return ['GROUP', group, CONSUMER, 'COUNT', 100, 'STREAMS', stream, after] as const;
}

function callsFor(fn: SinonStub, stream: string) {
  return fn.getCalls().filter((call) => call.args.includes(stream));
}

// Contract: ioredis 5.11.1 against Redis 7 stream semantics (XGROUP CREATE ... MKSTREAM / BUSYGROUP, XAUTOCLAIM ...
// JUSTID → [cursor, ids, deletedIds], XREADGROUP → [[key, [[id, fields | null], ...]]] or nil on BLOCK timeout,
// XREVRANGE → [[id, fields], ...], NOGROUP when the group or key is gone).
describe('StreamConsumer', () => {
  let cmd: FakeCommand;
  let conns: Record<StreamName, FakeLoopConn>;
  let duplicate: SinonStub;
  let handlers: Record<StreamName, SinonStub>;

  function createConsumer(options: Partial<StreamConsumerOptions> = {}) {
    const redis = { command: cmd, duplicate } as unknown as RedisService;
    return new StreamConsumer(
      redis,
      handlers,
      { keyPrefix: PREFIX, consumerName: CONSUMER, now: () => NOW, ...options },
      createLogger(),
    );
  }

  /** Starts the consumer, lets the loops run their stubbed batches, then stops it. */
  async function runOnce(consumer: StreamConsumer) {
    await consumer.start();
    await settle();
    await consumer.stop();
  }

  beforeEach(() => {
    cmd = createCommand();
    conns = {
      live: createLoopConn(),
      session: createLoopConn(),
      sessionEvent: createLoopConn(),
      connectionEvent: createLoopConn(),
    };
    duplicate = stub().callsFake(
      (purpose: string) => conns[purpose.replace('stream:', '') as StreamName],
    );
    handlers = createHandlers();
  });

  afterEach(() => {
    restore();
  });

  describe('#start group setup', () => {
    (Object.keys(GROUPS) as StreamName[]).forEach((name) => {
      it(`should create the ${GROUPS[name]} group on ${STREAMS[name]} from '$' with MKSTREAM ${TestTypes.EXTERNAL}`, async () => {
        await runOnce(createConsumer());

        assert.calledWithExactly(
          cmd.xgroup,
          'CREATE',
          STREAMS[name],
          GROUPS[name],
          '$',
          'MKSTREAM',
        );
      });
    });

    it(`should build group names from the configured keyPrefix ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer({ keyPrefix: 'side' }));

      assert.calledWithExactly(cmd.xgroup, 'CREATE', LIVE, 'side:live-processor', '$', 'MKSTREAM');
    });

    it(`should go on to recover pending entries when a group already exists (BUSYGROUP) ${TestTypes.EXTERNAL}`, async () => {
      cmd.xgroup
        .withArgs('CREATE')
        .rejects(new ReplyError('BUSYGROUP Consumer Group name already exists'));

      await runOnce(createConsumer());

      assert.callCount(cmd.xautoclaim, 4);
    });

    [
      { stream: SESSION, group: 'hub:racing-engineer' },
      { stream: LIVE, group: 'hub:racing-engineer' },
      { stream: LIVE, group: 'hub:stream-engineer' },
    ].forEach(({ stream, group }) => {
      it(`should destroy the legacy group ${group} on ${stream} ${TestTypes.EXTERNAL}`, async () => {
        await runOnce(createConsumer());

        assert.calledWithExactly(cmd.xgroup, 'DESTROY', stream, group);
      });
    });

    it(`should go on to recover pending entries when destroying a legacy group fails on a missing key ${TestTypes.EXTERNAL}`, async () => {
      cmd.xgroup
        .withArgs('DESTROY')
        .rejects(new ReplyError('ERR The XGROUP subcommand requires the key to exist'));

      await runOnce(createConsumer());

      assert.callCount(cmd.xautoclaim, 4);
    });

    it(`should resolve start() when group creation fails because Redis is down ${TestTypes.EXTERNAL}`, async () => {
      cmd.xgroup.rejects(new Error('Connection is closed.'));
      const consumer = createConsumer();

      await consumer.start();
      await consumer.stop();
    });

    it(`should skip recovery and seeding when group creation fails ${TestTypes.EXTERNAL}`, async () => {
      cmd.xgroup.rejects(new Error('Connection is closed.'));

      await runOnce(createConsumer());

      assert.notCalled(cmd.xautoclaim);
      assert.notCalled(cmd.xrevrange);
    });

    it(`should still start a read loop per stream when group creation fails ${TestTypes.EXTERNAL}`, async () => {
      cmd.xgroup.rejects(new Error('Connection is closed.'));

      await runOnce(createConsumer());

      assert.called(conns.live.xreadgroup);
      assert.called(conns.session.xreadgroup);
      assert.called(conns.sessionEvent.xreadgroup);
      assert.called(conns.connectionEvent.xreadgroup);
    });
  });

  describe('#start pending recovery', () => {
    it(`should reclaim idle entries with XAUTOCLAIM from cursor '0-0' with JUSTID ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      assert.calledWithExactly(
        cmd.xautoclaim,
        SESSION,
        GROUPS.session,
        CONSUMER,
        30_000,
        '0-0',
        'COUNT',
        100,
        'JUSTID',
      );
    });

    it(`should pass the configured reclaimIdleMs and batchSize to XAUTOCLAIM ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer({ reclaimIdleMs: 5_000, batchSize: 10 }));

      assert.calledWithExactly(
        cmd.xautoclaim,
        LIVE,
        GROUPS.live,
        CONSUMER,
        5_000,
        '0-0',
        'COUNT',
        10,
        'JUSTID',
      );
    });

    it(`should call XAUTOCLAIM again with the returned cursor until it returns '0-0' ${TestTypes.EXTERNAL}`, async () => {
      const cursor = idAgo(40_000, 3);
      cmd.xautoclaim
        .withArgs(SESSION, GROUPS.session, CONSUMER, 30_000, '0-0')
        .resolves([cursor, [idAgo(45_000), idAgo(44_000)], []]);
      cmd.xautoclaim
        .withArgs(SESSION, GROUPS.session, CONSUMER, 30_000, cursor)
        .resolves(['0-0', [idAgo(40_000, 3)], [idAgo(39_000)]]);

      await runOnce(createConsumer());

      const calls = callsFor(cmd.xautoclaim, SESSION);
      expect(calls.map((call) => call.args[4])).to.deep.equal(['0-0', cursor]);
    });

    it(`should read the own pending list from '0' after reclaiming ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      assert.calledWithExactly(cmd.xreadgroup, ...pendingRead(SESSION, GROUPS.session, '0'));
      expect(cmd.xautoclaim.calledBefore(cmd.xreadgroup)).to.equal(true);
    });

    it(`should read the next pending page from the last id of the previous page ${TestTypes.EXTERNAL}`, async () => {
      const first = connectionEntry(idAgo(2_000), 'rig-a');
      const last = connectionEntry(idAgo(1_000), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [first, last]));

      await runOnce(createConsumer());

      const afters = callsFor(cmd.xreadgroup, CONNECTION_EVENT).map((call) => call.args[7]);
      expect(afters).to.deep.equal(['0', last[0]]);
    });

    it(`should stop reading the pending list when Redis returns nil ${TestTypes.EXTERNAL}`, async () => {
      cmd.xreadgroup.withArgs(...pendingRead(LIVE, GROUPS.live, '0')).resolves(null);

      await runOnce(createConsumer());

      expect(callsFor(cmd.xreadgroup, LIVE)).to.have.length(1);
    });

    it(`should run the handler with the payload and id for a fresh pending entry ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(1_000), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [entry]));

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(handlers.connectionEvent, entry[1]![1], entry[0]);
    });

    it(`should ack a fresh pending entry after its handler ran ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(1_000), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [entry]));

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(cmd.xack, CONNECTION_EVENT, GROUPS.connectionEvent, entry[0]);
      assert.callOrder(handlers.connectionEvent, cmd.xack);
    });

    it(`should process a pending entry exactly maxPendingAgeMs old ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(60_000), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [entry]));

      await runOnce(createConsumer());

      assert.calledOnce(handlers.connectionEvent);
    });

    it(`should ack a pending entry older than maxPendingAgeMs without running the handler ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(60_001), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [entry]));

      await runOnce(createConsumer());

      assert.notCalled(handlers.connectionEvent);
      assert.calledOnceWithExactly(cmd.xack, CONNECTION_EVENT, GROUPS.connectionEvent, entry[0]);
    });

    it(`should judge staleness against the configured maxPendingAgeMs ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(6_000), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [entry]));

      await runOnce(createConsumer({ maxPendingAgeMs: 5_000 }));

      assert.notCalled(handlers.connectionEvent);
    });

    it(`should ack a pending entry whose message was trimmed (nil fields) without running the handler ${TestTypes.EXTERNAL}`, async () => {
      const trimmedId = idAgo(1_000);
      cmd.xreadgroup
        .withArgs(...pendingRead(SESSION, GROUPS.session, '0'))
        .resolves(readReply(SESSION, [[trimmedId, null]]));

      await runOnce(createConsumer());

      assert.notCalled(handlers.session);
      assert.calledOnceWithExactly(cmd.xack, SESSION, GROUPS.session, trimmedId);
    });

    it(`should process only the fresh entries of a page mixing fresh, stale and trimmed entries ${TestTypes.EXTERNAL}`, async () => {
      const stale = connectionEntry(idAgo(120_000), 'rig-a');
      const trimmed: RawEntry = [idAgo(90_000), null];
      const fresh = connectionEntry(idAgo(500), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [stale, trimmed, fresh]));

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(handlers.connectionEvent, fresh[1]![1], fresh[0]);
      expect(cmd.xack.getCalls().map((call) => call.args[2])).to.have.members([
        stale[0],
        trimmed[0],
        fresh[0],
      ]);
    });

    it(`should still ack a pending entry whose handler fails every attempt ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(1_000), 'rig-a');
      cmd.xreadgroup
        .withArgs(...pendingRead(CONNECTION_EVENT, GROUPS.connectionEvent, '0'))
        .resolves(readReply(CONNECTION_EVENT, [entry]));
      handlers.connectionEvent.rejects(new Error('decode failed'));

      await runOnce(createConsumer());

      assert.callCount(handlers.connectionEvent, 3);
      assert.calledOnceWithExactly(cmd.xack, CONNECTION_EVENT, GROUPS.connectionEvent, entry[0]);
    });

    it(`should finish pending recovery before seeding ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      expect(cmd.xreadgroup.lastCall.calledBefore(cmd.xrevrange.firstCall)).to.equal(true);
    });

    it(`should finish pending recovery before opening the read loop connections ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      expect(cmd.xreadgroup.lastCall.calledBefore(duplicate.firstCall)).to.equal(true);
    });
  });

  describe('#start seed', () => {
    it(`should scan the newest seedScan entries of the connection event stream with XREVRANGE ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      assert.calledWithExactly(cmd.xrevrange, CONNECTION_EVENT, '+', '-', 'COUNT', 20);
    });

    it(`should scan the newest seedScan entries of the session event stream with XREVRANGE ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      assert.calledWithExactly(cmd.xrevrange, SESSION_EVENT, '+', '-', 'COUNT', 20);
    });

    it(`should pass the configured seedScan to XREVRANGE ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer({ seedScan: 5 }));

      assert.calledWithExactly(cmd.xrevrange, CONNECTION_EVENT, '+', '-', 'COUNT', 5);
    });

    it(`should not seed the live or session telemetry streams ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      assert.calledTwice(cmd.xrevrange);
      expect(callsFor(cmd.xrevrange, LIVE)).to.have.length(0);
      expect(callsFor(cmd.xrevrange, SESSION)).to.have.length(0);
    });

    it(`should replay only the newest entry of each client, oldest client first ${TestTypes.EXTERNAL}`, async () => {
      // XREVRANGE returns newest first.
      const aNewest = connectionEntry('1765499999004-0', 'rig-a');
      const bNewest = connectionEntry('1765499999003-0', 'rig-b');
      const aOlder = connectionEntry('1765499999002-0', 'rig-a');
      const bOlder = connectionEntry('1765499999001-0', 'rig-b');
      cmd.xrevrange.withArgs(CONNECTION_EVENT).resolves([aNewest, bNewest, aOlder, bOlder]);

      await runOnce(createConsumer());

      expect(handlers.connectionEvent.getCalls().map((call) => call.args[1])).to.deep.equal([
        bNewest[0],
        aNewest[0],
      ]);
    });

    it(`should treat entries without client_id as one client and replay only the newest ${TestTypes.EXTERNAL}`, async () => {
      const newest = eventEntry('1765499999002-0', { active: false, ts: NOW });
      const older = eventEntry('1765499999001-0', { active: false, ts: NOW - 1 });
      cmd.xrevrange.withArgs(SESSION_EVENT).resolves([newest, older]);

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(handlers.sessionEvent, newest[1]![1], newest[0]);
    });

    it(`should seed the connection event stream before the session event stream ${TestTypes.EXTERNAL}`, async () => {
      cmd.xrevrange
        .withArgs(CONNECTION_EVENT)
        .resolves([connectionEntry('1765499999001-0', 'rig-a')]);
      cmd.xrevrange
        .withArgs(SESSION_EVENT)
        .resolves([eventEntry('1765499999002-0', { active: false, ts: NOW, client_id: 'rig-a' })]);

      await runOnce(createConsumer());

      assert.callOrder(handlers.connectionEvent, handlers.sessionEvent);
    });

    it(`should not ack seeded entries ${TestTypes.EXTERNAL}`, async () => {
      cmd.xrevrange
        .withArgs(CONNECTION_EVENT)
        .resolves([connectionEntry('1765499999001-0', 'rig-a')]);

      await runOnce(createConsumer());

      assert.notCalled(cmd.xack);
    });
  });

  describe('#start read loop', () => {
    (Object.keys(GROUPS) as StreamName[]).forEach((name) => {
      it(`should read ${STREAMS[name]} on its own duplicated connection ${TestTypes.EXTERNAL}`, async () => {
        await runOnce(createConsumer());

        assert.calledWithExactly(duplicate, `stream:${name}`);
        assert.calledWithExactly(
          conns[name].xreadgroup,
          'GROUP',
          GROUPS[name],
          CONSUMER,
          'COUNT',
          100,
          'BLOCK',
          100,
          'STREAMS',
          STREAMS[name],
          '>',
        );
      });
    });

    it(`should pass the configured batchSize and blockMs to XREADGROUP ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer({ batchSize: 10, blockMs: 250 }));

      assert.calledWithExactly(
        conns.live.xreadgroup,
        'GROUP',
        GROUPS.live,
        CONSUMER,
        'COUNT',
        10,
        'BLOCK',
        250,
        'STREAMS',
        LIVE,
        '>',
      );
    });

    it(`should run the handler with the payload and id of a new entry ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(10), 'rig-a');
      conns.connectionEvent.xreadgroup.onFirstCall().resolves(readReply(CONNECTION_EVENT, [entry]));

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(handlers.connectionEvent, entry[1]![1], entry[0]);
    });

    it(`should hand a field-per-column entry to the handler as a JSON object ${TestTypes.EXTERNAL}`, async () => {
      const id = idAgo(10);
      conns.session.xreadgroup
        .onFirstCall()
        .resolves(
          readReply(SESSION, [
            [id, ['_ts', '1765499999990', '_client', 'rig-a', 'FuelLevel', '12.5']],
          ]),
        );

      await runOnce(createConsumer());

      expect(JSON.parse(handlers.session.firstCall.args[0])).to.deep.equal({
        _ts: 1765499999990,
        _client: 'rig-a',
        FuelLevel: 12.5,
      });
    });

    it(`should ack each new entry on the command connection after its handler ran ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(10), 'rig-a');
      conns.connectionEvent.xreadgroup.onFirstCall().resolves(readReply(CONNECTION_EVENT, [entry]));

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(cmd.xack, CONNECTION_EVENT, GROUPS.connectionEvent, entry[0]);
      assert.callOrder(handlers.connectionEvent, cmd.xack);
    });

    it(`should run the handlers of a batch in stream order ${TestTypes.EXTERNAL}`, async () => {
      const first = connectionEntry(idAgo(20), 'rig-a');
      const second = connectionEntry(idAgo(10), 'rig-a');
      conns.connectionEvent.xreadgroup
        .onFirstCall()
        .resolves(readReply(CONNECTION_EVENT, [first, second]));

      await runOnce(createConsumer());

      expect(handlers.connectionEvent.getCalls().map((call) => call.args[1])).to.deep.equal([
        first[0],
        second[0],
      ]);
    });

    it(`should keep reading after a block times out with nil ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      expect(conns.live.xreadgroup.callCount).to.be.greaterThan(1);
    });

    it(`should try the handler maxAttempts times when it keeps failing ${TestTypes.EXTERNAL}`, async () => {
      conns.sessionEvent.xreadgroup
        .onFirstCall()
        .resolves(
          readReply(SESSION_EVENT, [
            eventEntry(idAgo(10), { active: false, ts: NOW, client_id: 'rig-a' }),
          ]),
        );
      handlers.sessionEvent.rejects(new Error('decode failed'));

      await runOnce(createConsumer());

      assert.callCount(handlers.sessionEvent, 3);
    });

    it(`should honour a configured maxAttempts ${TestTypes.EXTERNAL}`, async () => {
      conns.sessionEvent.xreadgroup
        .onFirstCall()
        .resolves(
          readReply(SESSION_EVENT, [
            eventEntry(idAgo(10), { active: false, ts: NOW, client_id: 'rig-a' }),
          ]),
        );
      handlers.sessionEvent.throws(new Error('decode failed'));

      await runOnce(createConsumer({ maxAttempts: 5 }));

      assert.callCount(handlers.sessionEvent, 5);
    });

    it(`should still ack an entry whose handler fails maxAttempts times ${TestTypes.EXTERNAL}`, async () => {
      const entry = eventEntry(idAgo(10), { active: false, ts: NOW, client_id: 'rig-a' });
      conns.sessionEvent.xreadgroup.onFirstCall().resolves(readReply(SESSION_EVENT, [entry]));
      handlers.sessionEvent.rejects(new Error('decode failed'));

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(cmd.xack, SESSION_EVENT, GROUPS.sessionEvent, entry[0]);
    });

    it(`should call a handler twice when it fails once then succeeds ${TestTypes.EXTERNAL}`, async () => {
      const entry = eventEntry(idAgo(10), { active: false, ts: NOW, client_id: 'rig-a' });
      conns.sessionEvent.xreadgroup.onFirstCall().resolves(readReply(SESSION_EVENT, [entry]));
      handlers.sessionEvent.onFirstCall().rejects(new Error('busy')).onSecondCall().resolves();

      await runOnce(createConsumer());

      assert.calledTwice(handlers.sessionEvent);
    });

    it(`should ack once an entry whose handler fails once then succeeds ${TestTypes.EXTERNAL}`, async () => {
      const entry = eventEntry(idAgo(10), { active: false, ts: NOW, client_id: 'rig-a' });
      conns.sessionEvent.xreadgroup.onFirstCall().resolves(readReply(SESSION_EVENT, [entry]));
      handlers.sessionEvent.onFirstCall().rejects(new Error('busy')).onSecondCall().resolves();

      await runOnce(createConsumer());

      assert.calledOnceWithExactly(cmd.xack, SESSION_EVENT, GROUPS.sessionEvent, entry[0]);
    });

    it(`should go on to the next entry of the batch after one exhausts its attempts ${TestTypes.EXTERNAL}`, async () => {
      const bad = connectionEntry(idAgo(20), 'rig-a');
      const good = connectionEntry(idAgo(10), 'rig-a');
      conns.connectionEvent.xreadgroup
        .onFirstCall()
        .resolves(readReply(CONNECTION_EVENT, [bad, good]));
      handlers.connectionEvent.withArgs(bad[1]![1], bad[0]).rejects(new Error('decode failed'));

      await runOnce(createConsumer());

      assert.calledWithExactly(handlers.connectionEvent, good[1]![1], good[0]);
      assert.calledWithExactly(cmd.xack, CONNECTION_EVENT, GROUPS.connectionEvent, good[0]);
    });
  });

  describe('#start read loop errors', () => {
    let clock: SinonFakeTimers;

    // Only setTimeout is faked: the fake blocking reads resolve on setImmediate.
    beforeEach(() => {
      clock = useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    const nogroup = () =>
      new ReplyError(
        "NOGROUP No such key 'iracing:telemetry:live' or consumer group 'test:live-processor' in XREADGROUP with GROUP option",
      );

    it(`should recreate the group on the command connection when XREADGROUP fails with NOGROUP ${TestTypes.EXTERNAL}`, async () => {
      conns.live.xreadgroup.onFirstCall().rejects(nogroup());

      await runOnce(createConsumer());

      const creates = cmd.xgroup
        .getCalls()
        .filter((call) => call.args[0] === 'CREATE' && call.args[1] === LIVE);
      expect(creates.map((call) => call.args)).to.deep.equal([
        ['CREATE', LIVE, GROUPS.live, '$', 'MKSTREAM'],
        ['CREATE', LIVE, GROUPS.live, '$', 'MKSTREAM'],
      ]);
    });

    it(`should read again without backing off after recreating a group ${TestTypes.EXTERNAL}`, async () => {
      conns.live.xreadgroup.onFirstCall().rejects(nogroup());

      await runOnce(createConsumer());

      expect(conns.live.xreadgroup.callCount).to.be.greaterThan(1);
    });

    it(`should back off errorBackoffMs before reading again when recreating the group fails ${TestTypes.EXTERNAL}`, async () => {
      const consumer = createConsumer();
      await consumer.start();
      cmd.xgroup.rejects(new Error('Connection is closed.'));
      conns.live.xreadgroup.onSecondCall().rejects(nogroup());
      await settle();
      const readsAfterError = conns.live.xreadgroup.callCount;

      await clock.tickAsync(999);
      await settle();
      const readsBeforeBackoff = conns.live.xreadgroup.callCount;
      await clock.tickAsync(1);
      await settle();

      expect(readsBeforeBackoff).to.equal(readsAfterError);
      expect(conns.live.xreadgroup.callCount).to.be.greaterThan(readsAfterError);
      await consumer.stop();
    });

    it(`should wait errorBackoffMs before reading again after another XREADGROUP error ${TestTypes.EXTERNAL}`, async () => {
      conns.live.xreadgroup
        .onFirstCall()
        .rejects(new ReplyError('LOADING Redis is loading the dataset in memory'));
      const consumer = createConsumer({ errorBackoffMs: 500 });
      await consumer.start();
      await settle();

      await clock.tickAsync(499);
      await settle();
      const readsBeforeBackoff = conns.live.xreadgroup.callCount;
      await clock.tickAsync(1);
      await settle();

      expect(readsBeforeBackoff).to.equal(1);
      expect(conns.live.xreadgroup.callCount).to.be.greaterThan(1);
      await consumer.stop();
    });

    it(`should not recreate the group after an error other than NOGROUP ${TestTypes.EXTERNAL}`, async () => {
      conns.live.xreadgroup
        .onFirstCall()
        .rejects(new ReplyError('LOADING Redis is loading the dataset in memory'));
      const consumer = createConsumer();
      await consumer.start();
      await settle();

      await clock.tickAsync(1000);
      await consumer.stop();

      expect(
        cmd.xgroup.getCalls().filter((call) => call.args[0] === 'CREATE' && call.args[1] === LIVE),
      ).to.have.length(1);
    });

    it(`should back off and then read again when an ack fails ${TestTypes.EXTERNAL}`, async () => {
      const entry = connectionEntry(idAgo(10), 'rig-a');
      conns.connectionEvent.xreadgroup.onFirstCall().resolves(readReply(CONNECTION_EVENT, [entry]));
      cmd.xack.rejects(new Error('Connection is closed.'));
      const consumer = createConsumer();
      await consumer.start();
      await settle();
      const readsAfterFailedAck = conns.connectionEvent.xreadgroup.callCount;

      await clock.tickAsync(1000);
      await settle();
      await consumer.stop();

      expect(readsAfterFailedAck).to.equal(1);
      expect(conns.connectionEvent.xreadgroup.callCount).to.be.greaterThan(1);
    });
  });

  describe('#stop', () => {
    it(`should disconnect every read loop connection ${TestTypes.EXTERNAL}`, async () => {
      await runOnce(createConsumer());

      assert.called(conns.live.disconnect);
      assert.called(conns.session.disconnect);
      assert.called(conns.sessionEvent.disconnect);
      assert.called(conns.connectionEvent.disconnect);
    });

    it(`should end the read loops so no read starts after stop() resolves ${TestTypes.EXTERNAL}`, async () => {
      const consumer = createConsumer();
      await consumer.start();
      await settle();
      await consumer.stop();
      const reads = conns.live.xreadgroup.callCount;

      await settle();

      expect(conns.live.xreadgroup.callCount).to.equal(reads);
    });

    it(`should resolve when a read is still blocked on Redis, by disconnecting its connection ${TestTypes.EXTERNAL}`, async () => {
      // A read during an outage never answers on its own; ioredis rejects it once the connection is disconnected.
      let rejectRead: (err: Error) => void = () => {};
      conns.live.xreadgroup
        .onFirstCall()
        .returns(new Promise((_resolve, reject) => (rejectRead = reject)));
      conns.live.disconnect.callsFake(() => rejectRead(new Error('Connection is closed.')));
      const consumer = createConsumer();
      await consumer.start();
      await settle();

      await consumer.stop();

      assert.calledOnce(conns.live.xreadgroup);
    });

    it(`should not back off when a read fails because stop() disconnected it ${TestTypes.EXTERNAL}`, async () => {
      const clock = useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      let rejectRead: (err: Error) => void = () => {};
      conns.live.xreadgroup
        .onFirstCall()
        .returns(new Promise((_resolve, reject) => (rejectRead = reject)));
      conns.live.disconnect.callsFake(() => rejectRead(new Error('Connection is closed.')));
      const consumer = createConsumer();
      await consumer.start();
      await settle();

      await consumer.stop();

      expect(clock.countTimers()).to.equal(0);
    });

    it(`should start no read loops when stop() is called while setup is still waiting on Redis ${TestTypes.EXTERNAL}`, async () => {
      let finishCreate: (reply: string) => void = () => {};
      cmd.xgroup.onFirstCall().returns(new Promise((resolve) => (finishCreate = resolve)));
      const consumer = createConsumer();

      const starting = consumer.start();
      await consumer.stop();
      finishCreate('OK');
      await starting;
      await settle();

      assert.notCalled(duplicate);
    });

    it(`should resolve stop() when start() was never called ${TestTypes.EXTERNAL}`, async () => {
      await createConsumer().stop();

      assert.notCalled(duplicate);
    });
  });
});
