import { describe, it, beforeEach } from 'mocha';
import { expect } from 'chai';
import { LiveProcessor } from '../../../src/pipeline/live-processor.js';

function mockRedis() {
  return { setex: async () => {}, publish: async () => 0, lpush: async () => 1, ltrim: async () => {}, expire: async () => {}, xack: async () => 1 } as any;
}

function makeLiveTick(overrides: Record<string, number | boolean> = {}): string {
  return JSON.stringify({
    brake: 0,
    throttle: 0.9,
    latAccel: 0.1,
    longAccel: 0.05,
    speed: 50,
    lapDistPct: 0.5,
    sessionTime: 100,
    ...overrides,
  });
}

describe('LiveProcessor (incident detection)', () => {
  it('FR-031: hero:incident emitted when |LongAccel| > 3g then speed drop > 20 m/s within 0.5s', () => {
    const incidents: string[] = [];
    const procInc = new LiveProcessor(mockRedis(), (type) => incidents.push(type));

    // High LongAccel spike (> 3g = 29.4 m/s²)
    procInc.onLiveTelemetry(makeLiveTick({ longAccel: -4.0, speed: 50 }));
    procInc.tick(1 / 60);
    // Speed drops > 20 m/s within 0.5s
    procInc.onLiveTelemetry(makeLiveTick({ longAccel: -0.5, speed: 28 })); // dropped 22 m/s
    procInc.tick(1 / 60);

    expect(incidents).to.include('hero:incident');

    // No event when only LongAccel condition without speed drop
    const incidents2: string[] = [];
    const procInc2 = new LiveProcessor(mockRedis(), (type) => incidents2.push(type));
    procInc2.onLiveTelemetry(makeLiveTick({ longAccel: -4.0, speed: 50 }));
    procInc2.tick(1 / 60);
    procInc2.onLiveTelemetry(makeLiveTick({ longAccel: -0.5, speed: 48 })); // speed barely dropped
    procInc2.tick(1 / 60);
    expect(incidents2).to.not.include('hero:incident');
  });
});
