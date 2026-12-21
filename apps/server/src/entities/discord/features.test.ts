import { expect } from 'chai';
import { restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import {
  InteractionResponseType,
  MessageFlags,
  type APIInteractionResponse,
  type APIMessageComponentInteraction,
} from 'discord-api-types/v10';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { BotHandle } from './bots.js';
import { DEFER_AFTER_MS, DiscordFeatures } from './features.js';

const UPDATED: APIInteractionResponse = {
  type: InteractionResponseType.UpdateMessage,
  data: { content: 'Confirmed', components: [] },
};

function click(customId: string, user = { id: '42', username: 'alex', global_name: 'Alex' }) {
  return {
    type: 3,
    token: 'interaction-token',
    data: { custom_id: customId, component_type: 2 },
    member: { user },
  } as unknown as APIMessageComponentInteraction;
}

describe('DiscordFeatures', () => {
  let logger: { warn: SinonStub };
  let editOriginal: SinonStub;
  let followUp: SinonStub;
  let bot: BotHandle;
  let features: DiscordFeatures;

  beforeEach(() => {
    logger = { warn: stub() };
    editOriginal = stub().resolves({});
    followUp = stub().resolves({});
    bot = { applicationId: '111', api: { editOriginal, followUp } } as unknown as BotHandle;
    features = new DiscordFeatures({ logger: logger as unknown as NamespacedLogger });
  });

  afterEach(() => restore());

  it(`should hand a click to the feature that registered its prefix, with its data and clicker ${TestTypes.ORCHESTRATION}`, async () => {
    const handler = stub().resolves(UPDATED);
    features.onComponent('test', handler);

    expect(await features.dispatch(bot, click('test:abc:def'))).to.deep.equal(UPDATED);
    const context = handler.firstCall.args[0];
    expect(context.data).to.equal('abc:def');
    expect(context.clicker).to.deep.equal({ id: '42', name: 'Alex' });
    expect(context.bot).to.equal(bot);
  });

  it(`should name the clicker by username when there is no display name, and outside a server ${TestTypes.ORCHESTRATION}`, async () => {
    const handler = stub().resolves(UPDATED);
    features.onComponent('test', handler);
    const dm = {
      ...click('test:x'),
      member: undefined,
      user: { id: '7', username: 'jordan', global_name: null },
    };

    await features.dispatch(bot, dm as unknown as APIMessageComponentInteraction);

    expect(handler.firstCall.args[0].clicker).to.deep.equal({ id: '7', name: 'jordan' });
  });

  it(`should tell the clicker privately when no feature handles the button ${TestTypes.ORCHESTRATION}`, async () => {
    const response = await features.dispatch(bot, click('retired:1'));

    expect(response).to.deep.equal({
      type: InteractionResponseType.ChannelMessageWithSource,
      data: { content: 'This button no longer works.', flags: MessageFlags.Ephemeral },
    });
  });

  it(`should answer privately and log when a feature throws ${TestTypes.ORCHESTRATION}`, async () => {
    features.onComponent('test', stub().rejects(new Error('boom')));

    const response = await features.dispatch(bot, click('test:1'));

    expect(response).to.deep.include({ type: InteractionResponseType.ChannelMessageWithSource });
    expect(logger.warn.calledWithMatch('A Discord feature failed')).to.equal(true);
  });

  it(`should refuse a prefix registered twice, or one with a colon ${TestTypes.UNIT}`, () => {
    features.onComponent('test', stub());

    expect(() => features.onComponent('test', stub())).to.throw('twice');
    expect(() => features.onComponent('a:b', stub())).to.throw('prefix');
  });

  it(`should stop routing a prefix once unregistered ${TestTypes.ORCHESTRATION}`, async () => {
    const off = features.onComponent('test', stub().resolves(UPDATED));
    off();

    const response = await features.dispatch(bot, click('test:1'));

    expect(response).to.deep.include({ type: InteractionResponseType.ChannelMessageWithSource });
  });

  describe('a late feature', () => {
    let clock: SinonFakeTimers;

    beforeEach(() => {
      clock = useFakeTimers();
    });

    it(`should answer "deferred update" in time, then edit the message with the feature's answer ${TestTypes.ORCHESTRATION}`, async () => {
      let finish!: (r: APIInteractionResponse) => void;
      features.onComponent('test', () => new Promise((resolve) => (finish = resolve)));

      const answered = features.dispatch(bot, click('test:1'));
      await clock.tickAsync(DEFER_AFTER_MS);

      expect(await answered).to.deep.equal({ type: InteractionResponseType.DeferredMessageUpdate });
      finish(UPDATED);
      await clock.tickAsync(0);
      expect(editOriginal.firstCall.args).to.deep.equal(['111', 'interaction-token', UPDATED.data]);
    });

    it(`should follow up with a late private message instead of editing ${TestTypes.ORCHESTRATION}`, async () => {
      let finish!: (r: APIInteractionResponse) => void;
      features.onComponent('test', () => new Promise((resolve) => (finish = resolve)));

      const answered = features.dispatch(bot, click('test:1'));
      await clock.tickAsync(DEFER_AFTER_MS);
      await answered;
      finish({
        type: InteractionResponseType.ChannelMessageWithSource,
        data: { content: 'Later' },
      });
      await clock.tickAsync(0);

      expect(followUp.firstCall.args).to.deep.equal([
        '111',
        'interaction-token',
        { content: 'Later' },
      ]);
      expect(editOriginal.called).to.equal(false);
    });
  });
});
