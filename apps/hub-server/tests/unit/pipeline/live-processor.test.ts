import { describe, it } from 'mocha';
import { expect } from 'chai';
import { LiveProcessor } from '../../../src/pipeline/live-processor.js';
import { liveFrame } from '../analysis/sim.js';

function mockRedis() {
  return {
    setex: async () => {},
    publish: async () => 0,
    lpush: async () => 1,
    ltrim: async () => {},
    expire: async () => {},
    xack: async () => 1,
  } as any;
}

// iRacing reports LongAccel in m/s²: 40 m/s² ≈ 4.1 g.
const SPIKE = -40;

describe('LiveProcessor (incident detection)', () => {
  it('emits hero:incident when |LongAccel| > 3 g is followed by a > 20 m/s speed drop within 0.5 s', () => {
    const incidents: string[] = [];
    const proc = new LiveProcessor(mockRedis(), (type) => incidents.push(type));
    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 28 }));
    expect(incidents).to.deep.equal(['hero:incident']);
  });

  it('does not emit without a speed drop, or when the drop comes too late', () => {
    const incidents: string[] = [];
    const proc = new LiveProcessor(mockRedis(), (type) => incidents.push(type));
    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: SPIKE, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -5, speed: 48 }));
    proc.onFrame(liveFrame({ ts: 3, sessionTime: 101, longAccel: -5, speed: 20 }));
    expect(incidents).to.deep.equal([]);
  });

  it('treats 4 m/s² (0.4 g) as normal braking', () => {
    const incidents: string[] = [];
    const proc = new LiveProcessor(mockRedis(), (type) => incidents.push(type));
    proc.onFrame(liveFrame({ ts: 1, sessionTime: 100, longAccel: -4, speed: 50 }));
    proc.onFrame(liveFrame({ ts: 2, sessionTime: 100.2, longAccel: -4, speed: 25 }));
    expect(incidents).to.deep.equal([]);
  });
});

describe('LiveProcessor (tows)', () => {
  it('publishes hero:tow when the tow time rises above 0 and when it returns', () => {
    const published: { type: string; payload: Record<string, unknown> }[] = [];
    const redis = {
      ...mockRedis(),
      publish: async (_channel: string, message: string) => {
        published.push(JSON.parse(message));
        return 0;
      },
    };
    const proc = new LiveProcessor(redis as any);
    for (const [ts, towS] of [
      [1, 0],
      [2, 95],
      [3, 94],
      [4, 0],
    ]) {
      proc.onFrame(
        liveFrame({ ts, sessionTime: 200 + ts, playerCarIdx: 0, playerCarTowTime: towS }),
      );
    }
    expect(published.filter((e) => e.type === 'hero:tow').map((e) => e.payload)).to.deep.equal([
      { carIdx: 0, towS: 95, phase: 'start' },
      { carIdx: 0, towS: 94, phase: 'end' },
    ]);
  });
});
