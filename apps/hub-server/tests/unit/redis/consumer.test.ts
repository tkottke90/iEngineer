import { describe, it } from 'mocha';
import { expect } from 'chai';
import { reclaimPendingMessages } from '../../../src/redis/consumer.js';

describe('Redis Consumer infrastructure', () => {
  it('XAUTOCLAIM unit test: reclaimPendingMessages uses configurable idleMs and returns reclaimedCount', async () => {
    const xautoclaimCalls: unknown[] = [];
    let reclaimedCount = 0;

    // Mock Redis with XAUTOCLAIM response
    const mockRedis = {
      xautoclaim: async (...args: unknown[]) => {
        xautoclaimCalls.push(args);
        // Return format: [nextId, entries, deletedIds]
        return [
          '0-0',
          [
            ['1-1', ['payload', '{"test":1}']],
            ['1-2', ['payload', '{"test":2}']],
          ],
          [],
        ];
      },
    } as any;

    reclaimedCount = await reclaimPendingMessages(mockRedis, 5000); // custom idleMs = 5000

    expect(xautoclaimCalls.length).to.be.greaterThan(0);
    // Verify idleMs was passed as 5000
    const firstCall = xautoclaimCalls[0] as unknown[];
    expect(firstCall).to.include(5000);
    // Should not be hardcoded to 3600000
    expect(firstCall).to.not.include(3600000);
    // reclaimedCount should reflect reclaimed entries
    expect(reclaimedCount).to.equal(8); // 2 entries per stream × 4 streams = 8
  });

  it('XREVRANGE startup seed: streamConsumerLoop calls XREVRANGE once before first XREADGROUP and passes result to onSessionEvent callback', async () => {
    const xrevrangeCalls: unknown[][] = [];
    const xreadgroupCalls: unknown[][] = [];
    const sessionEventPayloads: string[] = [];

    const abortSignal = { aborted: false };

    // Mock Redis consumer connection
    const loopConn = {
      xreadgroup: async (...args: unknown[]) => {
        xreadgroupCalls.push(args);
        // Abort after first call
        abortSignal.aborted = true;
        return null;
      },
      disconnect: () => {},
    };
    // Each stream loop gets its own duplicated connection.
    const mockConsumer = { duplicate: () => loopConn } as any;

    // Mock Redis command connection
    const mockCommand = {
      xrevrange: async (...args: unknown[]) => {
        xrevrangeCalls.push(args as unknown[]);
        return [
          [
            '1-0',
            [
              'payload',
              '{"active":true,"ts":123,"track_name":"Test","player_car_name":"BMW","player_car_idx":3,"session_type":"Race","wall_clock_time":"12:00"}',
            ],
          ],
        ] as any;
      },
      xack: async () => 1,
    } as any;

    const { streamConsumerLoop } = await import('../../../src/redis/consumer.js');

    await streamConsumerLoop(
      mockConsumer,
      mockCommand,
      {
        live: async () => {},
        session: async () => {},
        sessionEvent: async (payload) => {
          sessionEventPayloads.push(payload);
        },
      },
      abortSignal,
    );

    // Without a connection handler only the session stream is seeded: XREVRANGE once.
    expect(xrevrangeCalls.length).to.equal(1);
    expect(xreadgroupCalls.length).to.be.greaterThan(0);
    expect(xrevrangeCalls[0]).to.include('iracing:events:session');
    expect(xrevrangeCalls[0]).to.include('+');
    expect(xrevrangeCalls[0]).to.include('-');
    // Result must be passed to onSessionEvent
    expect(sessionEventPayloads.length).to.equal(1);
    expect(sessionEventPayloads[0]).to.include('track_name');
  });

  it('recreates a consumer group that vanished (NOGROUP) and keeps reading', async () => {
    const signal = { aborted: false };
    const groupCreates: unknown[][] = [];
    const reads = new Map<string, number>();
    const delivered: string[] = [];

    const loopConn = {
      xreadgroup: async (...args: unknown[]) => {
        const stream = String(args[args.length - 2]);
        const n = (reads.get(stream) ?? 0) + 1;
        reads.set(stream, n);
        if (stream !== 'iracing:telemetry:live') {
          if (n > 3) signal.aborted = true;
          return null;
        }
        if (n === 1) throw new Error('NOGROUP No such key or consumer group');
        signal.aborted = true;
        return [[stream, [['1-0', ['payload', 'after-recreate']]]]];
      },
      disconnect: () => {},
    };
    const mockCommand = {
      xrevrange: async () => [],
      xgroup: async (...args: unknown[]) => {
        groupCreates.push(args);
        return 'OK';
      },
      xack: async () => 1,
    } as any;

    const { streamConsumerLoop } = await import('../../../src/redis/consumer.js');
    await streamConsumerLoop(
      { duplicate: () => loopConn } as any,
      mockCommand,
      {
        live: async (payload) => {
          delivered.push(payload);
        },
        session: async () => {},
        sessionEvent: async () => {},
      },
      signal,
    );

    expect(groupCreates).to.have.length(1);
    expect(groupCreates[0]).to.deep.equal([
      'CREATE',
      'iracing:telemetry:live',
      'hub:live-processor',
      '$',
      'MKSTREAM',
    ]);
    expect(delivered).to.deep.equal(['after-recreate']);
  });

  it('seeds the newest event of each client, oldest first', async () => {
    const seen: string[] = [];
    const entries = [
      ['4-0', ['payload', '{"active":true,"client_id":"B","n":4}']],
      ['3-0', ['payload', '{"active":true,"client_id":"A","n":3}']],
      ['2-0', ['payload', '{"active":true,"client_id":"B","n":2}']],
      ['1-0', ['payload', '{"active":true,"n":1}']],
    ];
    const abort = { aborted: false };
    const loopConn = {
      xreadgroup: async () => {
        abort.aborted = true;
        return null;
      },
      disconnect: () => {},
    };
    const { streamConsumerLoop } = await import('../../../src/redis/consumer.js');
    await streamConsumerLoop(
      { duplicate: () => loopConn } as any,
      { xrevrange: async () => entries, xack: async () => 1 } as any,
      {
        live: () => {},
        session: () => {},
        sessionEvent: (p) => {
          seen.push(JSON.parse(p).n);
        },
      } as any,
      abort,
    );
    expect(seen).to.deep.equal([1, 3, 4]);
  });
});
