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
