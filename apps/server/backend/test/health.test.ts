import { expect } from 'chai';
import { getHealth } from '../src/handlers/health.js';

describe('getHealth', () => {
  it('returns 200 with status ok', async () => {
    const res = await getHealth({ params: {}, query: {}, body: undefined });
    expect(res).to.deep.equal({ status: 200, body: { status: 'ok' } });
  });
});
