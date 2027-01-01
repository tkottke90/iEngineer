import { randomBytes } from 'node:crypto';
import { InteractionType, type APIMessageComponentInteraction } from 'discord-api-types/v10';
import { expect } from 'chai';
import { stub, type SinonStub } from 'sinon';
import type { ScheduleAlertRow } from '../../dao/schedule-alerts.dao.js';
import { DiscordFeatures } from '../discord/features.js';
import { registerAlertButton } from '../discord/features/schedule-alerts.js';
import type { BotHandle } from '../discord/bots.js';
import { AlertRunner } from './alert-runner.js';
import { PlanUpdater } from './plan-updater.js';
import type { ScheduleTimes } from './alert-times.js';
import { TestTypes } from '../../../test/helpers/test-types.js';

const MIN = 60_000;
const T0 = Date.parse('2027-01-02T12:00:00Z');
const ALEX = 1;
const SAM = 2;
const SAM_DISCORD = '222222222222222222';

/** The alert rows, kept as the DAO would: they outlive a runner, as the table outlives a restart. */
function alertStore() {
  const rows: ScheduleAlertRow[] = [];
  const set = async (id: number, fields: Partial<ScheduleAlertRow>) =>
    void Object.assign(rows.find((r) => r.id === id)!, fields);
  return {
    rows,
    ofSchedule: async () => rows.map((r) => ({ ...r })),
    findById: async (id: number) => rows.find((r) => r.id === id) ?? null,
    claim: async (a: {
      start: Date;
      userId: number;
      kind: string;
      slots: number[];
      channelId: string;
    }) => {
      const row = {
        ...a,
        id: rows.length + 1,
        scheduleId: 9,
        announcedStart: a.start,
        shownStart: a.start,
        shownAt: new Date(0),
        messageId: null,
        attempts: 0,
        sentAt: null,
        ackedAt: null,
        replacedAt: null,
      } as unknown as ScheduleAlertRow;
      rows.push(row);
      return { ...row };
    },
    markSent: (id: number, messageId: string, at: Date) => set(id, { messageId, sentAt: at }),
    markFailed: (id: number, attempts: number) => set(id, { attempts }),
    markShown: (id: number, start: Date, at: Date) => set(id, { shownStart: start, shownAt: at }),
    markReplaced: (id: number, at: Date) => set(id, { replacedAt: at }),
    ack: async (id: number, at: Date) => {
      const row = rows.find((r) => r.id === id)!;
      if (row.ackedAt) return false;
      row.ackedAt = at;
      return true;
    },
  };
}

describe('AlertRunner', () => {
  let now: number;
  let samStart: number;
  let store: ReturnType<typeof alertStore>;
  let createMessage: SinonStub;
  let editMessage: SinonStub;
  let features: DiscordFeatures;
  let runner: AlertRunner;
  let bot: BotHandle;
  let report: SinonStub;
  let changed: SinonStub;

  const row = {
    id: 9,
    ownerId: ALEX,
    name: 'Spa 24h',
    status: 'final',
    startsAt: new Date(T0),
    offPlanMin: 10,
    stintMin: 60,
    discordChannelId: 'c',
    durationMin: 120,
    lapTimeMs: null as number | null,
    planState: 'on',
    announced: null as Record<string, unknown> | null,
  };

  /** Who the plan has in each slot; a test reshuffles it. */
  let drivers: number[];

  const times = (): ScheduleTimes => ({
    source: 'live',
    lapMs: 2 * MIN,
    stopInLaps: null,
    inPits: false,
    staleSince: null,
    heldSince: null,
    forecast: {
      basis: 'race',
      plan: { state: 'on', driftMin: 0 },
      fairShare: { value: null, drivers: [] },
    } as never,
    slots: [
      { slotNo: 1, state: 'running', driverId: ALEX, start: T0, end: samStart },
      { slotNo: 2, state: 'ahead', driverId: SAM, start: samStart, end: samStart + 60 * MIN },
    ],
  });

  const member = (userId: number) => ({
    userId,
    alertLeadMin: 10,
    colour: '#000000',
    joinedAt: new Date(T0),
    availability: {},
    availabilitySetAt: null,
    preferredHours: [],
    timeZone: null,
    targetStints: null,
    preferencesSetAt: null,
    fairShareOptOut: false,
  });

  const makeRunner = () =>
    new AlertRunner({
      schedules: {
        alerting: async () => [row] as never,
        detail: async () =>
          ({
            row,
            positions: drivers.map((userId, i) => ({ slotNo: i + 1, role: 'driver', userId })),
            pins: [],
            last: null,
            members: [member(ALEX), member(SAM)],
            names: new Map([
              [ALEX, 'Alex'],
              [SAM, 'Sam'],
            ]),
          }) as never,
      },
      alerts: store as never,
      users: { discordOf: async () => new Map([[SAM, { id: SAM_DISCORD, name: 'Sam' }]]) },
      bots: { botOf: async () => bot, posted: stub().resolves(), report },
      times: { timesFor: async () => times() },
      changed,
      repairs: { run: async () => {} },
      planUpdates: new PlanUpdater({
        schedules: {
          saveAnnounced: async (_id, announced) =>
            void (row.announced = structuredClone(announced) as never),
        },
        bots: { posted: stub().resolves(), report },
      }),
      logger: { warn: stub() } as never,
      now: () => now,
    });

  const at = async (ms: number) => {
    now = ms;
    await runner.tick();
  };

  const press = (alertId: number, discordId: string, by: BotHandle = bot) =>
    features.dispatch(by, {
      type: InteractionType.MessageComponent,
      data: { custom_id: `schedule:${alertId}` },
      message: { content: 'the alert' },
      member: { user: { id: discordId, username: 'sam' } },
      token: randomBytes(8).toString('hex'),
    } as unknown as APIMessageComponentInteraction);

  const content = (call: number) => createMessage.getCall(call).args[1].content as string;

  beforeEach(() => {
    samStart = T0 + 60 * MIN;
    drivers = [ALEX, SAM];
    row.announced = null;
    row.planState = 'on';
    row.status = 'final';
    store = alertStore();
    createMessage = stub().callsFake(async () => ({ id: `m${createMessage.callCount}` }));
    editMessage = stub().resolves();
    report = stub().resolves();
    changed = stub();
    bot = {
      userId: ALEX,
      tokenRejected: false,
      api: { createMessage, editMessage },
    } as unknown as BotHandle;
    features = new DiscordFeatures({ logger: { warn: stub() } as never });
    registerAlertButton({
      features,
      alerts: store as never,
      users: { discordOf: async () => new Map([[SAM, { id: SAM_DISCORD, name: 'Sam' }]]) },
      ownerOf: async () => ALEX,
      acknowledged: changed,
    });
    runner = makeRunner();
  });

  it(`should ping the linked driver at their lead time, with the button ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 50 * MIN);

    expect(createMessage.calledOnce).to.equal(true);
    const [channel, body] = createMessage.firstCall.args;
    expect(channel).to.equal('c');
    expect(body.content).to.contain(`<@${SAM_DISCORD}> you’re driving`);
    expect(body.allowed_mentions).to.deep.equal({ users: [SAM_DISCORD] });
    expect(body.components[0].components[0].custom_id).to.equal('schedule:1');
  });

  it(`should skip the handover once the driver has answered ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 50 * MIN);

    const answer = await press(1, SAM_DISCORD);
    await at(T0 + 57 * MIN);

    expect(JSON.stringify(answer)).to.contain('Acknowledged by sam');
    expect(createMessage.calledOnce).to.equal(true);
  });

  it(`should send the handover to a driver who has not answered ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 50 * MIN);
    await at(T0 + 57 * MIN);

    expect(createMessage.callCount).to.equal(2);
    expect(content(1)).to.contain('box in about 2 laps: you take over from Alex');
  });

  it(`should count only the addressed member’s press ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 50 * MIN);

    const answer = await press(1, '999999999999999999');

    expect(JSON.stringify(answer)).to.contain('This one is for Sam');
    expect(store.rows[0]!.ackedAt).to.equal(null);
  });

  it(`should refuse a press through another owner’s bot ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 50 * MIN);

    const answer = await press(1, SAM_DISCORD, { ...bot, userId: 99 });

    expect(JSON.stringify(answer)).to.contain('no longer works');
    expect(store.rows[0]!.ackedAt).to.equal(null);
  });

  it(`should post a new alert and retire the old one when the turn moves far ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 50 * MIN);
    samStart = T0 + 90 * MIN;

    await at(T0 + 52 * MIN);

    expect(createMessage.callCount).to.equal(2);
    expect(editMessage.firstCall.args[2].content).to.equal('This alert was replaced.');
    expect(JSON.stringify(await press(1, SAM_DISCORD))).to.contain('was replaced');
  });

  it(`should try again in a channel the owner changes to ${TestTypes.ORCHESTRATION}`, async () => {
    createMessage.rejects(Object.assign(new Error('Missing Access'), { status: 403 }));
    await at(T0 + 50 * MIN);
    createMessage.resetBehavior();
    createMessage.resolves({ id: 'm2' });
    row.discordChannelId = 'other';

    await at(T0 + 51 * MIN);

    expect(createMessage.lastCall.args[0]).to.equal('other');
    row.discordChannelId = 'c';
  });

  it(`should stop checking a Final schedule long past its end ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 48 * 60 * MIN);

    expect(createMessage.called).to.equal(false);
  });

  const updates = () =>
    createMessage
      .getCalls()
      .map((c) => c.args[1].content as string)
      .filter((c) => c.startsWith('Plan update'));

  it(`should post one update for a reshuffle, and no more after a restart ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 - 60 * MIN);
    drivers = [SAM, ALEX];

    await at(T0 - 59 * MIN);
    runner = makeRunner();
    await at(T0 - 58 * MIN);

    expect(updates()).to.have.length(1);
    expect(updates()[0]).to.contain(`<@${SAM_DISCORD}>`);
  });

  it(`should keep updates ten minutes apart, but not hold back off plan ${TestTypes.ORCHESTRATION}`, async () => {
    row.status = 'live';
    await at(T0 - 60 * MIN);
    drivers = [SAM, ALEX];
    await at(T0 - 59 * MIN);
    drivers = [ALEX, SAM];
    await at(T0 - 55 * MIN);
    expect(updates()).to.have.length(1);

    row.planState = 'off';
    await at(T0 - 54 * MIN);

    expect(updates()).to.have.length(2);
    expect(updates()[1]).to.contain('Off plan').and.to.contain(`<@${SAM_DISCORD}>`);
  });

  it(`should try a failed update again no sooner than ten minutes later ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 - 60 * MIN);
    drivers = [SAM, ALEX];
    createMessage.rejects(Object.assign(new Error('boom'), { status: 500 }));

    await at(T0 - 59 * MIN);
    await at(T0 - 55 * MIN);
    expect(updates()).to.have.length(1);
    await at(T0 - 48 * MIN);

    expect(updates()).to.have.length(2);
  });

  it(`should not post twice after a restart ${TestTypes.ORCHESTRATION}`, async () => {
    await at(T0 + 50 * MIN);
    runner = makeRunner();

    await at(T0 + 51 * MIN);

    expect(createMessage.calledOnce).to.equal(true);
  });

  it(`should try a failed post three times, and a refused one once ${TestTypes.ORCHESTRATION}`, async () => {
    createMessage.rejects(Object.assign(new Error('boom'), { status: 500 }));
    for (let i = 0; i < 5; i++) await at(T0 + 50 * MIN + i * 15_000);
    expect(createMessage.callCount).to.equal(3);
    expect(report.callCount).to.equal(3);

    store.rows.length = 0;
    createMessage.resetHistory();
    createMessage.rejects(Object.assign(new Error('Missing Access'), { status: 403 }));
    await at(T0 + 52 * MIN);
    await at(T0 + 52 * MIN + 15_000);
    expect(createMessage.callCount).to.equal(1);
  });
});
