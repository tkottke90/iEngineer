import { expect } from 'chai';
import { restore, stub, type SinonStub } from 'sinon';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { DiscordError } from '../errors/discord-error.js';
import { createDiscordRouter } from './discord.js';

const GUILD = '2222222222222222222';
const CHANNEL = '3333333333333333333';
const STATUS = { applicationId: '1111111111111111111', name: 'Pit Wall' };

describe('Discord bot routes', () => {
  const router = createDiscordRouter({
    requireUser: asUser({ id: 7, displayName: 'Jordan', groups: [] }),
  });
  let bots: Record<string, SinonStub>;
  let testMessage: { send: SinonStub };
  let app: Record<string, unknown>;

  beforeEach(() => {
    bots = {
      status: stub().resolves(STATUS),
      connect: stub().resolves(STATUS),
      disconnect: stub().resolves(),
      guilds: stub().resolves([{ id: GUILD, name: 'Team server' }]),
      channels: stub().resolves([{ id: CHANNEL, name: 'race-alerts' }]),
      setDestination: stub().resolves(STATUS),
    };
    testMessage = { send: stub().resolves(STATUS) };
    app = { discord: { bots, testMessage } };
  });

  afterEach(() => restore());

  it(`should show the caller's own bot ${TestTypes.ORCHESTRATION}`, async () => {
    expect(await callRouter(router, app, 'GET', '/bot')).to.deep.equal({
      status: 200,
      body: STATUS,
    });
    expect(bots.status!.firstCall.args).to.deep.equal([7]);
  });

  it(`should connect the caller's bot with the token ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'PUT', '/bot', { body: { token: ' abc.def ' } });

    expect(res.status).to.equal(200);
    expect(bots.connect!.firstCall.args).to.deep.equal([7, 'abc.def']);
  });

  it(`should refuse a connect without a token ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'PUT', '/bot', { body: {} });

    expect(res.status).to.equal(400);
    expect(bots.connect!.called).to.equal(false);
  });

  it(`should pass Discord's refusal on as a 400 ${TestTypes.ORCHESTRATION}`, async () => {
    bots.connect!.rejects(new DiscordError('invalid', 'Discord refused that token.'));

    const res = await callRouter(router, app, 'PUT', '/bot', { body: { token: 'x' } });

    expect(res.status).to.equal(400);
    expect(res.body).to.deep.include({ message: 'Discord refused that token.' });
  });

  it(`should disconnect the caller's bot ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'DELETE', '/bot');

    expect(res.status).to.equal(204);
    expect(bots.disconnect!.firstCall.args).to.deep.equal([7]);
  });

  it(`should list the bot's servers and a server's channels ${TestTypes.ORCHESTRATION}`, async () => {
    expect((await callRouter(router, app, 'GET', '/bot/guilds')).body).to.deep.equal([
      { id: GUILD, name: 'Team server' },
    ]);
    const channels = await callRouter(router, app, 'GET', `/bot/guilds/${GUILD}/channels`);

    expect(channels.status).to.equal(200);
    expect(bots.channels!.firstCall.args).to.deep.equal([7, GUILD]);
  });

  it(`should refuse a server id that is not a Discord id ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'GET', '/bot/guilds/12/channels');

    expect(res.status).to.equal(400);
    expect(bots.channels!.called).to.equal(false);
  });

  it(`should set where notifications go ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'PUT', '/bot/destination', {
      body: { guildId: GUILD, channelId: CHANNEL },
    });

    expect(res.status).to.equal(200);
    expect(bots.setDestination!.firstCall.args).to.deep.equal([7, GUILD, CHANNEL]);
  });

  it(`should send the test message to the caller's channel ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'POST', '/bot/test');

    expect(res).to.deep.equal({ status: 200, body: STATUS });
    expect(testMessage.send.firstCall.args).to.deep.equal([7]);
  });

  it(`should be 409 for a test without a destination ${TestTypes.ORCHESTRATION}`, async () => {
    testMessage.send.rejects(new DiscordError('conflict', 'Choose where notifications go first'));

    expect((await callRouter(router, app, 'POST', '/bot/test')).status).to.equal(409);
  });

  it(`should be 404 on every route while Discord is off ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, { discord: null }, 'GET', '/bot');

    expect(res.status).to.equal(404);
    expect(res.body).to.deep.include({
      message: 'Discord is not set up on this server',
      details: { code: 'off' },
    });
  });

  it(`should need a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(
      createDiscordRouter({ requireUser: refuseUser }),
      app,
      'GET',
      '/bot',
    );

    expect(res.status).to.equal(401);
  });
});
