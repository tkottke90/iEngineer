import { InteractionType, type APIMessageComponentInteraction } from 'discord-api-types/v10';
import type { ActualStop, ScheduleActuals } from '@iracing-engineer/types';
import { expect } from 'chai';
import { stub, type SinonStub } from 'sinon';
import { ScheduleError } from '../../errors/schedule-error.js';
import type { BotHandle } from '../discord/bots.js';
import { DiscordFeatures } from '../discord/features.js';
import { registerRepairButtons } from '../discord/features/repair-alerts.js';
import { RepairAlerter } from './repair-alerter.js';
import { TestTypes } from '../../../test/helpers/test-types.js';

const MIN = 60_000;
const T0 = Date.parse('2027-01-02T12:00:00Z');
const OWNER = 1;
const SAM = 2;
const SAM_DISCORD = '222222222222222222';
const iso = (ms: number) => new Date(ms).toISOString();

describe('RepairAlerter', () => {
  let now: number;
  let stop: ActualStop;
  let row: Record<string, unknown>;
  let createMessage: SinonStub;
  let editMessage: SinonStub;
  let correct: SinonStub;
  let bot: BotHandle;
  let features: DiscordFeatures;

  const actuals = () =>
    ({
      stops: [stop],
      incidents: [{ startedAt: stop.enteredAt, endedAt: null, costS: 660 }],
    }) as unknown as ScheduleActuals;

  const alerter = () =>
    new RepairAlerter({
      schedules: {
        saveRepairAsks: async (_id, asks) => void (row.repairAsks = structuredClone(asks)),
      },
      bots: { posted: stub().resolves(), report: stub().resolves() },
      actuals: { actualsFor: async () => actuals() },
    });

  const at = async (ms: number) => {
    now = ms;
    await alerter().run({ bundle: { row } as never, bot, now });
  };

  const press = (value: 'y' | 'n', discordId = SAM_DISCORD, by = bot) =>
    features.dispatch(by, {
      type: InteractionType.MessageComponent,
      data: { custom_id: `repair:9:${Date.parse(stop.enteredAt)}:${value}` },
      message: { content: 'the question' },
      member: { user: { id: discordId, username: 'sam' } },
      token: 't',
    } as unknown as APIMessageComponentInteraction);

  const body = (call = 0) => createMessage.getCall(call).args[1];

  beforeEach(() => {
    stop = {
      lap: 10,
      enteredAt: iso(T0),
      exitedAt: null,
      durationS: 660,
      kind: 'repair',
      repair: { certainty: 'probable', leftS: null, optLeftS: null },
      change: null,
      manual: null,
    };
    row = {
      id: 9,
      ownerId: OWNER,
      name: 'Spa 24h',
      status: 'live',
      repairAlerts: true,
      planState: 'off',
      offPlanMin: 10,
      discordChannelId: 'c',
      repairAsks: null,
    };
    createMessage = stub().callsFake(async () => ({ id: `m${createMessage.callCount}` }));
    editMessage = stub().resolves();
    bot = { userId: OWNER, api: { createMessage, editMessage } } as unknown as BotHandle;
    correct = stub().callsFake(async (_id, _user, _key, value: boolean) => {
      stop = {
        ...stop,
        repair: value ? { certainty: 'confirmed', leftS: null, optLeftS: null } : null,
        manual: { by: 'Sam', at: iso(now) },
      };
      return actuals();
    });
    features = new DiscordFeatures({ logger: { warn: stub() } as never });
    registerRepairButtons({
      features,
      users: { discordOf: async () => new Map([[SAM, { id: SAM_DISCORD, name: 'Sam' }]]) },
      scheduleOf: async () => ({ ownerId: OWNER, name: 'Spa 24h', memberIds: [OWNER, SAM] }),
      actuals: { actualsFor: async () => actuals(), correct },
    });
  });

  it(`should ask once, with both buttons and no ping ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 11 * MIN);
    await at(T0 + 12 * MIN);

    expect(createMessage.calledOnce).to.equal(true);
    expect(body().content).to.contain('stopped 11 min with a suspected repair');
    expect(body().components[0].components).to.have.length(2);
    expect(body().allowed_mentions).to.deep.equal({ parse: [] });
  });

  it(`should record a member's answer and remove the buttons ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 11 * MIN);

    const answer = await press('n');

    expect(correct.firstCall.args.slice(1, 4)).to.deep.equal([
      SAM,
      { target: 'stop', key: iso(T0), field: 'repair' },
      false,
    ]);
    expect(JSON.stringify(answer)).to.contain('Marked not a repair by Sam');
    expect((answer as { data: { components: unknown[] } }).data.components).to.deep.equal([]);
    expect(JSON.stringify(await press('y'))).to.contain('Already marked by Sam');
  });

  it(`should refuse an unlinked presser and another owner's bot ${TestTypes.ORCHESTRATION}`, async () => {
    expect(JSON.stringify(await press('y', '999999999999999999'))).to.contain('Connect your');
    expect(JSON.stringify(await press('y', SAM_DISCORD, { ...bot, userId: 99 }))).to.contain(
      'no longer works',
    );
    expect(correct.called).to.equal(false);
  });

  it(`should say why a finished race refuses an answer ${TestTypes.ORCHESTRATION}`, async () => {
    correct.rejects(new ScheduleError('read_only', 'This schedule is completed'));

    expect(JSON.stringify(await press('y'))).to.contain('This schedule is completed');
  });

  it(`should follow an answer given on the web, and report the finish once ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 11 * MIN);
    stop = { ...stop, manual: { by: 'Alex', at: iso(T0 + 12 * MIN) } };
    await at(T0 + 12 * MIN);
    stop = { ...stop, exitedAt: iso(T0 + 23 * MIN), durationS: 23 * 60 };
    row.planState = 'on';
    await at(T0 + 23 * MIN);
    await at(T0 + 24 * MIN);

    expect(editMessage.firstCall.args[2].content).to.contain('Marked a repair by Alex');
    expect(editMessage.firstCall.args[2].components).to.deep.equal([]);
    expect(createMessage.callCount).to.equal(2);
    expect(body(1).content).to.contain('Repair finished: 23 min');
  });

  it(`should edit again after a failed edit ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 11 * MIN);
    stop = { ...stop, manual: { by: 'Alex', at: iso(T0 + 12 * MIN) } };
    editMessage.onFirstCall().rejects(Object.assign(new Error('boom'), { status: 500 }));

    await at(T0 + 12 * MIN);
    await at(T0 + 12 * MIN + 15_000);
    await at(T0 + 12 * MIN + 30_000);

    expect(editMessage.callCount).to.equal(2);
  });

  it(`should try a failed question three times ${TestTypes.ORCHESTRATION}`, async () => {
    createMessage.rejects(Object.assign(new Error('boom'), { status: 500 }));

    for (let i = 0; i < 5; i++) await at(T0 + 11 * MIN + i * 15_000);

    expect(createMessage.callCount).to.equal(3);
  });
});
