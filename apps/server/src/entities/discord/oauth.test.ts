import { randomBytes } from 'node:crypto';
import { expect } from 'chai';
import { restore, stub, type SinonStub } from 'sinon';
import { DiscordLink, discordOauth } from './oauth.js';
import { TestTypes } from '../../../test/helpers/test-types.js';

describe('DiscordLink', () => {
  let users: { setDiscord: SinonStub; clearDiscord: SinonStub; discordOf: SinonStub };
  let exchange: SinonStub;
  let me: SinonStub;
  let now: number;

  const linkWith = (
    oauth: { clientId: string; clientSecret: string } | null = { clientId: '1', clientSecret: 's' },
  ) =>
    new DiscordLink({
      key: randomBytes(32),
      oauth,
      publicUrl: () => 'https://iengineer.example',
      users,
      logger: { warn: stub() } as never,
      clock: () => new Date(now),
    });

  beforeEach(() => {
    now = Date.parse('2027-01-02T10:00:00Z');
    users = {
      setDiscord: stub().resolves('linked'),
      clearDiscord: stub().resolves(),
      discordOf: stub().resolves(new Map()),
    };
    exchange = stub(discordOauth, 'exchange').resolves('token');
    me = stub(discordOauth, 'me').resolves({ id: '555', username: 'sam', global_name: 'Sam' });
  });

  afterEach(() => restore());

  const stateFrom = (url: string) => new URL(url).searchParams.get('state')!;

  it(`should send the user to Discord asking only who they are ${TestTypes.UNIT}`, () => {
    const url = new URL(linkWith().start(7));

    expect(url.origin + url.pathname).to.equal('https://discord.com/oauth2/authorize');
    expect(url.searchParams.get('scope')).to.equal('identify');
    expect(url.searchParams.get('redirect_uri')).to.equal(
      'https://iengineer.example/api/v1/discord/link/callback',
    );
  });

  it(`should store the account Discord names ${TestTypes.UNIT}`, async () => {
    const link = linkWith();

    const result = await link.finish(7, 'code', stateFrom(link.start(7)));

    expect(result).to.equal('ok');
    expect(users.setDiscord.firstCall.args).to.deep.equal([7, { id: '555', name: 'Sam' }]);
  });

  it(`should refuse a state made for another user ${TestTypes.UNIT}`, async () => {
    const link = linkWith();

    expect(await link.finish(8, 'code', stateFrom(link.start(7)))).to.equal('failed');
    expect(exchange.called).to.equal(false);
  });

  it(`should refuse an expired or altered state ${TestTypes.UNIT}`, async () => {
    const link = linkWith();
    const state = stateFrom(link.start(7));

    expect(await link.finish(7, 'code', `${state}x`)).to.equal('failed');
    now += 11 * 60_000;
    expect(await link.finish(7, 'code', state)).to.equal('failed');
    expect(exchange.called).to.equal(false);
  });

  it(`should say when another user holds the account ${TestTypes.UNIT}`, async () => {
    users.setDiscord.resolves('taken');
    const link = linkWith();

    expect(await link.finish(7, 'code', stateFrom(link.start(7)))).to.equal('taken');
  });

  it(`should report failed when Discord refuses the code ${TestTypes.UNIT}`, async () => {
    me.rejects(new Error('nope'));
    const link = linkWith();

    expect(await link.finish(7, 'code', stateFrom(link.start(7)))).to.equal('failed');
  });

  it(`should be unavailable without an OAuth app ${TestTypes.UNIT}`, async () => {
    const link = linkWith(null);

    expect(await link.status(7)).to.deep.equal({ available: false, account: null });
    expect(() => link.start(7)).to.throw('not set up');
  });
});
