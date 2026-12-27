import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { McpTokenRow, McpTokensDao } from '../../dao/mcp-tokens.dao.js';
import { AgentTokens, hashToken } from './tokens.js';
import { WebUseTracker } from './web-use.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-01-01T00:00:00Z');

describe('agent tokens', () => {
  let rows: McpTokenRow[];
  let lastWebUse: Date | null;
  let now: number;

  const dao = {
    listByUser: async (userId: number) => rows.filter((r) => r.userId === userId),
    createWithin: async (limit: number, token: Partial<McpTokenRow>) => {
      if (rows.filter((r) => r.userId === token.userId).length >= limit) return null;
      const row = {
        ...token,
        id: rows.length + 1,
        createdAt: new Date(now),
        lastUsedAt: null,
      } as McpTokenRow;
      rows.push(row);
      return row;
    },
    delete: async (userId: number, id: number) => {
      const i = rows.findIndex((r) => r.id === id && r.userId === userId);
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    },
    findByHash: async (hash: string) => rows.find((r) => r.tokenHash === hash) ?? null,
    touch: async (id: number, at: Date) => {
      rows.find((r) => r.id === id)!.lastUsedAt = at;
    },
  } as unknown as McpTokensDao;

  const service = () =>
    new AgentTokens(dao, { findById: async () => ({ lastWebUse }) as never }, () => now);

  const make = async (userId = 7) => {
    const made = await service().create(userId, {
      name: 'Laptop',
      scopes: ['live:read', 'overlays:read'],
      days: 30,
    });
    if (made === 'limit') throw new Error('limit');
    return made;
  };

  beforeEach(() => {
    rows = [];
    now = NOW;
    lastWebUse = new Date(NOW);
  });

  it(`should keep only the hash of a token ${TestTypes.UNIT}`, async () => {
    const { value } = await make();

    expect(value).to.match(/^ie_mcp_[A-Za-z0-9_-]{43}$/);
    expect(rows[0].tokenHash).to.equal(hashToken(value));
    expect(JSON.stringify(rows)).to.not.contain(value);
  });

  it(`should verify a token with its scopes and note its use ${TestTypes.UNIT}`, async () => {
    const { value } = await make();

    expect(await service().verify(value)).to.deep.equal({
      tokenId: 1,
      userId: 7,
      scopes: ['overlays:read', 'live:read'],
    });
    expect(rows[0].lastUsedAt).to.deep.equal(new Date(NOW));
  });

  it(`should refuse an unknown, revoked or expired token ${TestTypes.UNIT}`, async () => {
    const { value } = await make();
    expect(await service().verify(`ie_mcp_${'x'.repeat(43)}`)).to.equal(null);

    now = NOW + 30 * DAY;
    lastWebUse = new Date(now);
    expect(await service().verify(value)).to.equal(null);

    now = NOW;
    expect(await service().revoke(7, 1)).to.equal(true);
    expect(await service().verify(value)).to.equal(null);
  });

  it(`should refuse a token while its user is away from the web app ${TestTypes.UNIT}`, async () => {
    const { value } = await make();

    lastWebUse = new Date(NOW - 31 * DAY);
    expect(await service().verify(value)).to.equal(null);
    lastWebUse = null;
    expect(await service().verify(value)).to.equal(null);
    lastWebUse = new Date(NOW);
    expect(await service().verify(value)).to.not.equal(null);
  });

  it(`should not let one user revoke another's token ${TestTypes.UNIT}`, async () => {
    await make();

    expect(await service().revoke(8, 1)).to.equal(false);
    expect(rows).to.have.length(1);
  });

  it(`should allow ten tokens a user ${TestTypes.UNIT}`, async () => {
    for (let i = 0; i < 10; i++) await make();

    expect(await service().create(7, { name: 'x', scopes: ['overlays:read'], days: 30 })).to.equal(
      'limit',
    );
  });

  it(`should record web use at most hourly and retry after a failure ${TestTypes.UNIT}`, async () => {
    const written: number[] = [];
    let fail = false;
    const tracker = new WebUseTracker(
      async (userId) => {
        if (fail) throw new Error('down');
        written.push(userId);
      },
      { warn: () => {} } as never,
      () => now,
    );

    await tracker.note(7);
    await tracker.note(7);
    expect(written).to.deep.equal([7]);

    now += 60 * 60 * 1000;
    fail = true;
    await tracker.note(7);
    fail = false;
    await tracker.note(7);
    expect(written).to.deep.equal([7, 7]);
  });
});
