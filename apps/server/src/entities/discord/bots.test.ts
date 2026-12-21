import { expect } from 'chai';
import { restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type {
  DiscordBotConnection,
  DiscordBotRow,
  DiscordBotsDao,
} from '../../dao/discord-bots.dao.js';
import { isDiscordError } from '../../errors/discord-error.js';
import { DiscordBots } from './bots.js';
import { discordRest } from './rest.js';
import { decryptToken } from './secrets.js';

const KEY = Buffer.alloc(32, 3);
const TOKEN = 'MTEx.bot-token';
const APP = {
  id: '1111111111111111111',
  verify_key: 'ab'.repeat(32),
  name: 'Pit Wall app',
  bot: { username: 'Pit Wall' },
};
const GUILD = '2222222222222222222';
const CHANNEL = '3333333333333333333';

/** An in-memory stand-in for the table, one row per user. */
function memoryDao() {
  const rows = new Map<number, DiscordBotRow>();
  const at = new Date('2026-12-21T12:00:00.000Z');
  const change = async (userId: number, data: Partial<DiscordBotRow>) => {
    const row = rows.get(userId);
    if (!row) return null;
    rows.set(userId, { ...row, ...data });
    return rows.get(userId)!;
  };
  const dao = {
    rows,
    findByUser: async (userId: number) => rows.get(userId) ?? null,
    findByApplication: async (id: string) =>
      [...rows.values()].find((r) => r.applicationId === id) ?? null,
    connect: async (userId: number, bot: DiscordBotConnection) => {
      const old = rows.get(userId);
      const same = old?.applicationId === bot.applicationId;
      rows.set(userId, {
        guildId: null,
        channelId: null,
        endpointVerifiedAt: null,
        postError: null,
        postErrorAt: null,
        testNonce: null,
        testMessageId: null,
        testSentAt: null,
        confirmedAt: null,
        confirmedById: null,
        confirmedByName: null,
        createdAt: at,
        updatedAt: at,
        ...(same ? old : {}),
        ...bot,
        userId,
        tokenRejectedAt: null,
      } as DiscordBotRow);
      return rows.get(userId)!;
    },
    delete: async (userId: number) => {
      const row = rows.get(userId) ?? null;
      rows.delete(userId);
      return row;
    },
    setDestination: (userId: number, guildId: string, channelId: string) =>
      change(userId, { guildId, channelId }),
    markEndpointVerified: (userId: number) => change(userId, { endpointVerifiedAt: at }),
    markTokenRejected: (userId: number) => change(userId, { tokenRejectedAt: at }),
    setPostError: (userId: number, postError: string) =>
      change(userId, { postError, postErrorAt: at }),
    clearPostError: (userId: number) => change(userId, { postError: null, postErrorAt: null }),
  };
  return dao;
}

function apiError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

describe('DiscordBots', () => {
  let dao: ReturnType<typeof memoryDao>;
  let get: SinonStub;
  let create: SinonStub;
  let logger: { warn: SinonStub; info: SinonStub };
  let publicUrl: string | null;
  let bots: DiscordBots;

  beforeEach(() => {
    dao = memoryDao();
    get = stub().callsFake(async (route: string) => {
      if (route === '/applications/@me') return APP;
      if (route === '/users/@me/guilds') return [{ id: GUILD, name: 'Team server' }];
      if (route === `/guilds/${GUILD}/channels`) {
        return [
          { id: '5555555555555555555', name: 'voice', type: 2, position: 0 },
          { id: CHANNEL, name: 'race-alerts', type: 0, position: 2 },
          { id: '4444444444444444444', name: 'news', type: 5, position: 1 },
        ];
      }
      throw apiError(404, 'Unknown Guild');
    });
    create = stub(discordRest, 'create').returns({ get } as never);
    logger = { warn: stub(), info: stub() };
    publicUrl = 'https://iengineer.example.com';
    bots = new DiscordBots({
      dao: dao as unknown as DiscordBotsDao,
      key: KEY,
      publicUrl: () => publicUrl,
      logger: logger as unknown as NamespacedLogger,
    });
  });

  afterEach(() => restore());

  describe('#connect', () => {
    it(`should take the application, its key and the bot's name from Discord, and seal the token ${TestTypes.ORCHESTRATION}`, async () => {
      const status = await bots.connect(7, TOKEN);

      expect(create.firstCall.args[0]).to.equal(TOKEN);
      const row = dao.rows.get(7)!;
      expect(row).to.include({
        applicationId: APP.id,
        publicKey: APP.verify_key,
        botName: 'Pit Wall',
      });
      expect(row.tokenEncrypted).not.to.include(TOKEN);
      expect(decryptToken(KEY, row.tokenEncrypted)).to.equal(TOKEN);
      expect(status).to.include({ applicationId: APP.id, name: 'Pit Wall' });
    });

    it(`should refuse a token Discord refuses, without storing it ${TestTypes.ORCHESTRATION}`, async () => {
      get.rejects(apiError(401, '401: Unauthorized'));

      const err = await bots.connect(7, TOKEN).catch((e: unknown) => e);

      expect(isDiscordError(err) && err.code).to.equal('invalid');
      expect((err as Error).message).not.to.include(TOKEN);
      expect(dao.rows.size).to.equal(0);
    });

    it(`should say Discord is unreachable rather than blame the token ${TestTypes.ORCHESTRATION}`, async () => {
      get.rejects(new Error('fetch failed'));

      const err = await bots.connect(7, TOKEN).catch((e: unknown) => e);

      expect(isDiscordError(err) && err.code).to.equal('unavailable');
    });

    it(`should refuse a bot another account has connected ${TestTypes.ORCHESTRATION}`, async () => {
      stub(dao, 'connect').rejects(Object.assign(new Error('duplicate'), { sqlState: '23505' }));

      const err = await bots.connect(7, TOKEN).catch((e: unknown) => e);

      expect(isDiscordError(err) && err.code).to.equal('conflict');
    });
  });

  describe('#status', () => {
    it(`should give the endpoint URL and install link, never the token ${TestTypes.ORCHESTRATION}`, async () => {
      await bots.connect(7, TOKEN);

      const status = await bots.status(7);

      expect(status.endpointUrl).to.equal(
        `https://iengineer.example.com/api/v1/discord/interactions/${APP.id}`,
      );
      expect(status.installUrl).to.include(`client_id=${APP.id}`);
      expect(JSON.stringify(status)).not.to.include(TOKEN);
      expect(JSON.stringify(status)).not.to.include('v1.');
      expect(status.test).to.equal(null);
    });

    it(`should give the last test and who confirmed it ${TestTypes.ORCHESTRATION}`, async () => {
      await bots.connect(7, TOKEN);
      const at = new Date('2026-12-21T18:00:00.000Z');
      dao.rows.set(7, {
        ...dao.rows.get(7)!,
        testNonce: 'n',
        testSentAt: at,
        confirmedAt: at,
        confirmedByName: 'Alex',
      });

      expect((await bots.status(7)).test).to.deep.equal({
        sentAt: at.toISOString(),
        confirmedAt: at.toISOString(),
        confirmedBy: 'Alex',
      });
    });

    it(`should have no endpoint URL without a public address ${TestTypes.ORCHESTRATION}`, async () => {
      await bots.connect(7, TOKEN);
      publicUrl = null;

      expect((await bots.status(7)).endpointUrl).to.equal(null);
    });

    it(`should be not_found for a user with no bot ${TestTypes.ORCHESTRATION}`, async () => {
      const err = await bots.status(7).catch((e: unknown) => e);

      expect(isDiscordError(err) && err.code).to.equal('not_found');
    });
  });

  describe('channels and the destination', () => {
    beforeEach(() => bots.connect(7, TOKEN));

    it(`should list the text and announcement channels in Discord's order ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await bots.channels(7, GUILD)).to.deep.equal([
        { id: '4444444444444444444', name: 'news' },
        { id: CHANNEL, name: 'race-alerts' },
      ]);
    });

    it(`should set a destination in a server the bot is in ${TestTypes.ORCHESTRATION}`, async () => {
      const status = await bots.setDestination(7, GUILD, CHANNEL);

      expect(status.destination).to.deep.equal({ guildId: GUILD, channelId: CHANNEL });
    });

    it(`should refuse a server the bot is not in, or a channel it cannot post in ${TestTypes.ORCHESTRATION}`, async () => {
      const otherGuild = await bots
        .setDestination(7, '9999999999999999999', CHANNEL)
        .catch((e) => e);
      const voice = await bots.setDestination(7, GUILD, '5555555555555555555').catch((e) => e);

      expect(isDiscordError(otherGuild) && otherGuild.code).to.equal('invalid');
      expect(isDiscordError(voice) && voice.code).to.equal('invalid');
      expect(dao.rows.get(7)!.channelId).to.equal(null);
    });
  });

  describe('#report', () => {
    beforeEach(() => bots.connect(7, TOKEN));

    it(`should mark the token rejected on a 401, and build a new client for a new token ${TestTypes.ORCHESTRATION}`, async () => {
      const bot = (await bots.botOf(7))!;

      await bots.report(bot, apiError(401, '401: Unauthorized'));

      expect(dao.rows.get(7)!.tokenRejectedAt).to.be.instanceOf(Date);
      expect((await bots.botOf(7))!.tokenRejected).to.equal(true);
    });

    it(`should record a refused post, and clear it after the next success ${TestTypes.ORCHESTRATION}`, async () => {
      await bots.report((await bots.botOf(7))!, apiError(403, 'Missing Access'));
      expect(dao.rows.get(7)!.postError).to.equal('Missing Access');

      await bots.posted((await bots.botOf(7))!);

      expect(dao.rows.get(7)!.postError).to.equal(null);
    });

    it(`should only log another failure ${TestTypes.ORCHESTRATION}`, async () => {
      await bots.report((await bots.botOf(7))!, new Error('fetch failed'));

      expect(dao.rows.get(7)!).to.include({ postError: null, tokenRejectedAt: null });
      expect(logger.warn.called).to.equal(true);
    });
  });

  describe('handles', () => {
    it(`should keep one REST client per bot while its token is the same ${TestTypes.ORCHESTRATION}`, async () => {
      await bots.connect(7, TOKEN);
      create.resetHistory();

      const a = (await bots.botOf(7))!;
      const b = (await bots.botByApplication(APP.id))!;

      expect(a.rest).to.equal(b.rest);
      expect(create.callCount).to.equal(1);
    });
  });
});
