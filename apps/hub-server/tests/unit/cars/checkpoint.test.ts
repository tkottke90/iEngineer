import { describe, it } from 'mocha';
import { expect } from 'chai';
import { fakeRedis } from './fake-redis.js';
import { CheckpointStore, type CarCheckpointEntry } from '../../../src/cars/checkpoint.js';

const entry: CarCheckpointEntry = {
  occupant: { id: '1', name: 'Ann', startedAt: 1000, midStint: false },
  exit: { at: 900, lap: 3 },
  stint: { stintNo: 2, driverId: '1', startedAt: 900, startLap: 3 },
  lastStintNo: 2,
  onPit: false,
};

describe('CheckpointStore', () => {
  it('round-trips the session identity and clears it', async () => {
    const r = fakeRedis();
    const s = new CheckpointStore(r);
    await s.saveIdentity({ base: '77', sessionNum: 2, key: '77:2' }, 5000);
    expect(await s.loadIdentity(6000)).to.include({ base: '77', sessionNum: 2, key: '77:2' });
    await s.clearIdentity();
    expect(await s.loadIdentity(6000)).to.equal(null);
  });

  it('ignores an identity from a session that is long over, and garbage', async () => {
    const r = fakeRedis();
    const s = new CheckpointStore(r);
    await s.saveIdentity({ base: '77', sessionNum: 0, key: '77:0' }, 0);
    expect(await s.loadIdentity(25 * 3600 * 1000)).to.equal(null);
    r.kv.set('hub:session-identity', '{nope');
    expect(await s.loadIdentity()).to.equal(null);
    r.kv.set('hub:session-identity', JSON.stringify({ base: 5, key: 'x' }));
    expect(await s.loadIdentity()).to.equal(null);
  });

  it('round-trips car state, skips bad fields and sets a TTL once the session ends', async () => {
    const r = fakeRedis();
    const s = new CheckpointStore(r);
    await s.saveCars('77:0', new Map([[3, entry]]));
    r.hashes.get('hub:car-state:77:0').junk = 'not json';
    r.hashes.get('hub:car-state:77:0')['x'] = JSON.stringify(entry);
    const back = await s.loadCars('77:0');
    expect([...back.keys()]).to.deep.equal([3]);
    expect(back.get(3)).to.deep.equal(entry);
    await s.expireCars('77:0');
    expect(r.ttl.get('hub:car-state:77:0')).to.equal(24 * 3600);
  });
});
