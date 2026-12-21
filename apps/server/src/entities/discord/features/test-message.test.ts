import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { ButtonStyle, InteractionResponseType, MessageFlags } from 'discord-api-types/v10';
import { TestTypes } from '../../../../test/helpers/test-types.js';
import { isDiscordError } from '../../../errors/discord-error.js';
import type { BotHandle } from '../bots.js';
import type { ComponentHandler } from '../features.js';
import { TestMessage, testMessage } from './test-message.js';

const AT = new Date('2026-12-21T18:00:00.000Z');

describe('TestMessage', () => {
  let handler: ComponentHandler;
  let bot: BotHandle;
  let createMessage: SinonStub;
  let dao: { findByUser: SinonStub; setTest: SinonStub; confirmTest: SinonStub };
  let bots: { botOf: SinonStub; posted: SinonStub; report: SinonStub; statusOf: SinonStub };
  let test: TestMessage;

  beforeEach(() => {
    createMessage = stub().resolves({ id: '4444444444444444444' });
    bot = {
      userId: 7,
      destination: { guildId: '2', channelId: '3' },
      api: { createMessage },
    } as unknown as BotHandle;
    dao = {
      findByUser: stub().resolves({ testNonce: 'current' }),
      setTest: stub().callsFake(async () => ({ userId: 7 })),
      confirmTest: stub().resolves({}),
    };
    bots = {
      botOf: stub().resolves(bot),
      posted: stub().resolves(),
      report: stub().resolves(),
      statusOf: stub().returns({ name: 'Pit Wall' }),
    };
    test = new TestMessage({
      bots,
      features: {
        onComponent: (_prefix: string, h: ComponentHandler) => ((handler = h), () => {}),
      },
      dao,
      clock: () => AT,
    });
  });

  afterEach(() => restore());

  describe('#send', () => {
    it(`should post a Confirm button carrying a fresh nonce, and record it ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await test.send(7)).to.deep.equal({ name: 'Pit Wall' });

      const [channel, body] = createMessage.firstCall.args;
      const button = body.components[0].components[0];
      expect(channel).to.equal('3');
      expect(button).to.include({ style: ButtonStyle.Success, label: 'Confirm' });
      const nonce = button.custom_id.slice('test:'.length);
      expect(nonce).to.match(/^[\w-]{22}$/);
      assert.calledOnceWithExactly(dao.setTest, 7, {
        nonce,
        messageId: '4444444444444444444',
        sentAt: AT,
      });
      assert.calledOnceWithExactly(bots.posted, bot);
    });

    it(`should give every test its own nonce ${TestTypes.UNIT}`, () => {
      expect(testMessage('a')).not.to.deep.equal(testMessage('b'));
    });

    it(`should refuse without a destination ${TestTypes.ORCHESTRATION}`, async () => {
      bots.botOf.resolves({ ...bot, destination: null });

      const err = await test.send(7).catch((e: unknown) => e);

      expect(isDiscordError(err) && err.code).to.equal('conflict');
      assert.notCalled(createMessage);
    });

    it(`should refuse without a bot ${TestTypes.ORCHESTRATION}`, async () => {
      bots.botOf.resolves(null);

      const err = await test.send(7).catch((e: unknown) => e);

      expect(isDiscordError(err) && err.code).to.equal('not_found');
    });

    it(`should record and pass on Discord's refusal of the post ${TestTypes.ORCHESTRATION}`, async () => {
      const refused = Object.assign(new Error('Missing Access'), { status: 403 });
      createMessage.rejects(refused);

      const err = await test.send(7).catch((e: unknown) => e);

      assert.calledOnceWithExactly(bots.report, bot, refused);
      expect((err as Error).message).to.equal('Discord refused the post: Missing Access');
      assert.notCalled(dao.setTest);
    });
  });

  describe('a click', () => {
    const clicker = { id: '42', name: 'Alex' };

    it(`should record the current test's confirmation and turn the message into it ${TestTypes.ORCHESTRATION}`, async () => {
      const response = await handler({ bot, clicker, data: 'current', interaction: {} as never });

      assert.calledOnceWithExactly(dao.confirmTest, 7, clicker, AT);
      expect(response).to.deep.equal({
        type: InteractionResponseType.UpdateMessage,
        data: {
          content: 'Confirmed by Alex at <t:1797876000:t>: buttons reach iEngineer.',
          components: [],
          allowed_mentions: { parse: [] },
        },
      });
    });

    it(`should answer an older test's button privately, recording nothing ${TestTypes.ORCHESTRATION}`, async () => {
      const response = await handler({ bot, clicker, data: 'older', interaction: {} as never });

      assert.notCalled(dao.confirmTest);
      expect(response).to.deep.equal({
        type: InteractionResponseType.ChannelMessageWithSource,
        data: { content: 'This test was replaced by a newer one.', flags: MessageFlags.Ephemeral },
      });
    });
  });
});
