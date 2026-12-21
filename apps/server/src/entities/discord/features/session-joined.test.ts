import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../../../test/helpers/test-types.js';
import type { JoinedListener } from '../../session-membership.js';
import type { BotHandle } from '../bots.js';
import { registerSessionJoined, sessionJoinedText } from './session-joined.js';

const KEY = '90000001:2';
const AT = new Date('2026-12-21T18:00:00.000Z');
const INFO = {
  session_type: 'Qualifying',
  track_display_name: 'Sebring International Raceway',
  track_name: 'sebring',
  player_car_idx: 12,
  player_car_name: 'Porsche 911 GT3 R (992)',
  drivers: [{ car_idx: 12, car_screen_name: 'Porsche 911 GT3 R (992)' }],
} as unknown as SessionEvent;

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('sessionJoinedText', () => {
  it(`should name the user, the session, the track, the car and the time ${TestTypes.UNIT}`, () => {
    expect(
      sessionJoinedText({
        name: 'Jordan Hayes',
        sessionType: 'Qualifying',
        track: 'Sebring International Raceway',
        car: 'Porsche 911 GT3 R (992)',
        at: AT,
      }),
    ).to.equal(
      '**Jordan Hayes** joined **Qualifying** · Sebring International Raceway · Porsche 911 GT3 R (992) · <t:1797876000:t>',
    );
  });

  it(`should leave out what the session does not give ${TestTypes.UNIT}`, () => {
    expect(sessionJoinedText({ name: 'Jordan', at: AT })).to.equal(
      '**Jordan** joined a session · <t:1797876000:t>',
    );
    expect(sessionJoinedText({ name: 'Jordan', sessionType: 'unknown', at: AT })).to.equal(
      '**Jordan** joined a session · <t:1797876000:t>',
    );
  });

  it(`should show Discord formatting in a name as written ${TestTypes.UNIT}`, () => {
    expect(sessionJoinedText({ name: '*Fast_Guy*', at: AT })).to.match(
      /^\*\*\\\*Fast\\_Guy\\\*\*\* joined/,
    );
  });
});

describe('registerSessionJoined', () => {
  let listener: JoinedListener;
  let bot: BotHandle;
  let createMessage: SinonStub;
  let botOf: SinonStub;
  let posted: SinonStub;
  let report: SinonStub;
  let claimSessionNotice: SinonStub;
  let logger: { warn: SinonStub };

  beforeEach(() => {
    createMessage = stub().resolves({ id: 'm1' });
    bot = {
      userId: 7,
      destination: { guildId: '2', channelId: '3' },
      tokenRejected: false,
      api: { createMessage },
    } as unknown as BotHandle;
    botOf = stub().resolves(bot);
    posted = stub().resolves();
    report = stub().resolves();
    claimSessionNotice = stub().resolves(true);
    logger = { warn: stub() };
    registerSessionJoined({
      bots: { botOf, posted, report },
      dao: { claimSessionNotice },
      membership: { onJoined: (l: JoinedListener) => ((listener = l), () => {}) },
      sessionInfoOf: (key) => (key === KEY ? INFO : null),
      nameOf: async (userId) => (userId === 7 ? 'Jordan Hayes' : null),
      logger: logger as unknown as NamespacedLogger,
      clock: () => AT,
    });
  });

  afterEach(() => restore());

  it(`should post the join in the owner's channel, and clear a past post error ${TestTypes.ORCHESTRATION}`, async () => {
    listener({ sessionKey: KEY, userId: 7, carIdx: 12 });
    await flush();

    assert.calledOnceWithExactly(claimSessionNotice, 7, KEY);
    expect(createMessage.firstCall.args).to.deep.equal([
      '3',
      {
        content:
          '**Jordan Hayes** joined **Qualifying** · Sebring International Raceway · Porsche 911 GT3 R (992) · <t:1797876000:t>',
        allowed_mentions: { parse: [] },
      },
    ]);
    assert.calledOnceWithExactly(posted, bot);
  });

  it(`should not post a session already announced, as after a restart ${TestTypes.ORCHESTRATION}`, async () => {
    claimSessionNotice.resolves(false);

    listener({ sessionKey: KEY, userId: 7, carIdx: 12 });
    await flush();

    assert.notCalled(createMessage);
  });

  it(`should skip a user without a bot, a destination or a valid token ${TestTypes.ORCHESTRATION}`, async () => {
    botOf.onFirstCall().resolves(null);
    botOf.onSecondCall().resolves({ ...bot, destination: null });
    botOf.onThirdCall().resolves({ ...bot, tokenRejected: true });

    for (let i = 0; i < 3; i++) listener({ sessionKey: KEY, userId: 7, carIdx: 12 });
    await flush();

    assert.notCalled(claimSessionNotice);
    assert.notCalled(createMessage);
  });

  it(`should leave out the car of a car it does not know ${TestTypes.ORCHESTRATION}`, async () => {
    listener({ sessionKey: KEY, userId: 7, carIdx: 4 });
    await flush();

    expect(createMessage.firstCall.args[1].content).not.to.include('Porsche');
  });

  it(`should record a refused post on the bot ${TestTypes.ORCHESTRATION}`, async () => {
    const refused = Object.assign(new Error('Missing Access'), { status: 403 });
    createMessage.rejects(refused);

    listener({ sessionKey: KEY, userId: 7, carIdx: 12 });
    await flush();

    assert.calledOnceWithExactly(report, bot, refused);
    assert.notCalled(posted);
  });

  it(`should log a failure before posting, never throwing into the join ${TestTypes.ORCHESTRATION}`, async () => {
    botOf.rejects(new Error('db down'));

    expect(() => listener({ sessionKey: KEY, userId: 7, carIdx: 12 })).not.to.throw();
    await flush();

    assert.calledWithMatch(logger.warn, 'Announcing a session join failed');
  });
});
