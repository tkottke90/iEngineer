import { describe, it } from 'mocha';
import { expect } from 'chai';
import { EventEmitter } from 'node:events';
import {
  CameraService,
  parsePresence,
  validateRequest,
} from '../../../src/camera/camera-service.js';

const presence = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    clientId: 'c1',
    platform: 'windows',
    cameraSupported: true,
    iracingConnected: true,
    ts: 1,
    ...o,
  });

const session = {
  active: true,
  ts: 1,
  drivers: [
    {
      car_idx: 1,
      user_name: 'J',
      car_number: '007',
      team_name: '',
      car_class_id: 1,
      car_class_short_name: '',
      car_screen_name: '',
      is_spectator: false,
      is_pace_car: false,
    },
  ],
  camera_groups: [{ group_num: 9, group_name: 'TV1' }],
} as never;

/** Fake Redis pair: `cmd` (GET/PUBLISH) and `sub` (subscribe + message events). */
function fakeRedis(opts: {
  presence?: string | null;
  receivers?: number;
  ack?: (cmd: any) => object | null;
}) {
  const sub = Object.assign(new EventEmitter(), { subscribe: async () => 1 });
  const published: any[] = [];
  const cmd = {
    get: async () => opts.presence ?? null,
    publish: async (_ch: string, msg: string) => {
      const command = JSON.parse(msg);
      published.push(command);
      const ack = opts.ack?.(command);
      if (ack) setTimeout(() => sub.emit('message', 'camera:ack', JSON.stringify(ack)), 5);
      return opts.receivers ?? 1;
    },
  };
  return { cmd: cmd as any, sub: sub as any, published };
}

async function service(r: ReturnType<typeof fakeRedis>, ackTimeoutMs = 100) {
  const s = new CameraService(r.cmd, r.sub, {
    ackTimeoutMs,
    presencePollMs: 60_000,
    sessionInfo: () => session,
  });
  await s.start();
  return s;
}

describe('CameraService', () => {
  it('publishes a v1 command and resolves with the matching ack', async () => {
    const r = fakeRedis({
      presence: presence(),
      ack: (c) => ({ v: 1, id: c.id, status: 'applied', clientId: 'c1', ts: 2 }),
    });
    const s = await service(r);
    const res = await s.switchCamera({ carNumber: '007', group: 9 });
    expect(res.outcome).to.equal('applied');
    expect(r.published[0]).to.include({
      v: 1,
      action: 'switch_num',
      carNumber: '007',
      group: 9,
      camera: 0,
    });
    expect(res.id).to.equal(r.published[0].id);
    expect(s.getLastCommand()).to.deep.equal(res);
    s.stop();
  });

  it('passes through rejected/error acks with their reason and ignores unrelated acks', async () => {
    const r = fakeRedis({
      presence: presence(),
      ack: (c) => ({
        v: 1,
        id: c.id,
        status: 'error',
        reason: 'SendNotifyMessage failed',
        clientId: 'c1',
        ts: 2,
      }),
    });
    const s = await service(r);
    r.sub.emit(
      'message',
      'camera:ack',
      JSON.stringify({ v: 1, id: 'other', status: 'applied', clientId: 'x', ts: 1 }),
    );
    const res = await s.switchCamera({ carNumber: '007', group: 9 });
    expect(res).to.include({ outcome: 'error', reason: 'SendNotifyMessage failed' });
    s.stop();
  });

  it('reports every non-delivery path without assuming success', async () => {
    const cases: Array<[Parameters<typeof fakeRedis>[0], unknown, string]> = [
      [{ presence: presence() }, { carNumber: '7a', group: 9 }, 'invalid'],
      [{ presence: presence() }, { carNumber: '007', group: 3 }, 'invalid'],
      [{ presence: presence() }, { carNumber: '7', group: 9 }, 'invalid'],
      [{ presence: null }, { carNumber: '007', group: 9 }, 'not_connected'],
      [
        { presence: presence({ cameraSupported: false, platform: 'macos' }) },
        { carNumber: '007', group: 9 },
        'unsupported',
      ],
      [{ presence: presence(), receivers: 0 }, { carNumber: '007', group: 9 }, 'not_delivered'],
      [{ presence: presence() }, { carNumber: '007', group: 9 }, 'timeout'],
    ];
    for (const [redis, req, outcome] of cases) {
      const r = fakeRedis(redis);
      const s = await service(r, 50);
      const res = await s.switchCamera(req);
      expect(res.outcome, JSON.stringify(req)).to.equal(outcome);
      if (outcome === 'invalid' || outcome === 'not_connected' || outcome === 'unsupported') {
        expect(r.published, `${outcome} publishes nothing`).to.have.length(0);
      }
      s.stop();
    }
  });

  it('validates shape and ranges without session info', () => {
    expect(validateRequest({ carNumber: '12', group: 1 }, null)).to.deep.equal({
      ok: true,
      value: { carNumber: '12', group: 1, camera: 0 },
    });
    expect(validateRequest({ carNumber: '1234', group: 1 }, null).ok).to.equal(false);
    expect(validateRequest({ carNumber: '1', group: 0 }, null).ok).to.equal(false);
    expect(validateRequest({ carNumber: '1', group: 1, camera: -1 }, null).ok).to.equal(false);
    expect(validateRequest(null, null).ok).to.equal(false);
  });

  it('parses presence defensively', () => {
    expect(parsePresence(presence())?.clientId).to.equal('c1');
    expect(parsePresence(presence({ v: 2 }))).to.equal(null);
    expect(parsePresence('nope')).to.equal(null);
    expect(parsePresence(null)).to.equal(null);
  });
});
