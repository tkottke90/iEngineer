import { expect } from 'chai';
import { restore, stub, type SinonStub } from 'sinon';
import type { Db } from '../prisma/db.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { DiscordBotsDao, type DiscordBotRow } from './discord-bots.dao.js';

const BOT = {
  applicationId: '1111111111111111111',
  publicKey: 'ab'.repeat(32),
  tokenEncrypted: 'v1.a.b.c',
  botName: 'Pit Wall',
};

function row(over: Partial<DiscordBotRow> = {}): DiscordBotRow {
  const at = new Date('2026-12-21T12:00:00.000Z');
  return {
    userId: 7,
    ...BOT,
    guildId: '2222222222222222222',
    channelId: '3333333333333333333',
    endpointVerifiedAt: at,
    tokenRejectedAt: at,
    postError: null,
    postErrorAt: null,
    testNonce: 'nonce',
    testMessageId: '4444444444444444444',
    testSentAt: at,
    confirmedAt: null,
    confirmedById: null,
    confirmedByName: null,
    createdAt: at,
    updatedAt: at,
    ...over,
  };
}

// Contract: @prisma/orm-postgres 8.0.0-rc.28 collection API (`first`, `upsert`, `where().update()`,
// `where().delete()`).
describe('DiscordBotsDao', () => {
  let createNotice: SinonStub;
  let first: SinonStub;
  let upsert: SinonStub;
  let update: SinonStub;
  let remove: SinonStub;
  let where: SinonStub;
  let dao: DiscordBotsDao;

  beforeEach(() => {
    first = stub().resolves(null);
    upsert = stub().callsFake(async ({ create }) => create);
    update = stub().resolves(null);
    remove = stub().resolves(null);
    where = stub().returns({ update, delete: remove });
    createNotice = stub().resolves({});
    const db = {
      orm: {
        public: {
          DiscordBots: { first, upsert, where },
          DiscordSessionNotices: { create: createNotice },
        },
      },
    } as unknown as Db;
    dao = DiscordBotsDao.createInstance(db);
  });

  afterEach(() => restore());

  describe('#connect', () => {
    it(`should create the user's bot keyed by the user ${TestTypes.EXTERNAL}`, async () => {
      await dao.connect(7, BOT);

      const { create, conflictOn } = upsert.firstCall.args[0];
      expect(conflictOn).to.deep.equal({ userId: 7 });
      expect(create).to.include({ userId: 7, ...BOT });
    });

    it(`should keep the destination and test when the token is replaced for the same application ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(row());

      await dao.connect(7, { ...BOT, tokenEncrypted: 'v1.d.e.f' });

      const { update: changes } = upsert.firstCall.args[0];
      expect(changes).to.include({ tokenEncrypted: 'v1.d.e.f', tokenRejectedAt: null });
      expect(changes).not.to.have.property('guildId');
      expect(changes).not.to.have.property('testNonce');
    });

    it(`should start over for another application ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(row({ applicationId: '9999999999999999999' }));

      await dao.connect(7, BOT);

      expect(upsert.firstCall.args[0].update).to.include({
        guildId: null,
        channelId: null,
        endpointVerifiedAt: null,
        testNonce: null,
        confirmedAt: null,
        tokenRejectedAt: null,
      });
    });
  });

  describe('#findByApplication', () => {
    it(`should look the bot up by its application id ${TestTypes.EXTERNAL}`, async () => {
      first.resolves(row());

      expect(await dao.findByApplication(BOT.applicationId)).to.deep.equal(row());
      expect(first.firstCall.args[0]).to.deep.equal({ applicationId: BOT.applicationId });
    });
  });

  describe('updates', () => {
    it(`should set the destination on the user's row and stamp the change ${TestTypes.EXTERNAL}`, async () => {
      await dao.setDestination(7, '2', '3');

      expect(where.firstCall.args[0]).to.deep.equal({ userId: 7 });
      expect(update.firstCall.args[0]).to.include({ guildId: '2', channelId: '3' });
      expect(update.firstCall.args[0].updatedAt).to.be.instanceOf(Date);
    });

    it(`should record and clear a post error ${TestTypes.EXTERNAL}`, async () => {
      const at = new Date('2026-12-21T13:00:00.000Z');
      await dao.setPostError(7, 'Missing Access', at);
      await dao.clearPostError(7);

      expect(update.firstCall.args[0]).to.include({ postError: 'Missing Access', postErrorAt: at });
      expect(update.secondCall.args[0]).to.include({ postError: null, postErrorAt: null });
    });
  });

  describe('#delete', () => {
    it(`should delete the user's bot ${TestTypes.EXTERNAL}`, async () => {
      remove.resolves(row());

      expect(await dao.delete(7)).to.deep.equal(row());
      expect(where.firstCall.args[0]).to.deep.equal({ userId: 7 });
    });
  });

  describe('#claimSessionNotice', () => {
    it(`should claim a session's notice the first time ${TestTypes.EXTERNAL}`, async () => {
      expect(await dao.claimSessionNotice(7, '90000001:0')).to.equal(true);
      expect(createNotice.firstCall.args[0]).to.deep.equal({ userId: 7, sessionKey: '90000001:0' });
    });

    it(`should not claim it again: the row is already there ${TestTypes.EXTERNAL}`, async () => {
      createNotice.rejects(Object.assign(new Error('duplicate'), { sqlState: '23505' }));

      expect(await dao.claimSessionNotice(7, '90000001:0')).to.equal(false);
    });

    it(`should pass any other failure on ${TestTypes.EXTERNAL}`, async () => {
      createNotice.rejects(new Error('db down'));

      const err = await dao.claimSessionNotice(7, '90000001:0').catch((e: unknown) => e);

      expect((err as Error).message).to.equal('db down');
    });
  });
});
