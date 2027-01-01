import { expect } from 'chai';
import { stub, type SinonStub } from 'sinon';
import { ScheduleAlertStatus } from './alert-status.js';
import { TestTypes } from '../../../test/helpers/test-types.js';

describe('ScheduleAlertStatus', () => {
  let row: Record<string, unknown>;
  let botOf: SinonStub;
  let alerts: unknown[];
  let publicUrl: string | null;

  const status = (userId = 1, discordOn = true) =>
    new ScheduleAlertStatus({
      schedules: { get: stub().resolves({ members: [{ userId: 1 }, { userId: 2 }] }) } as never,
      rows: stub().callsFake(async () => row) as never,
      alerts: { ofSchedule: async () => alerts } as never,
      users: { discordOf: async () => new Map([[1, { id: '1', name: 'Jo' }]]) },
      publicUrl: () => publicUrl,
      bots: () => (discordOn ? ({ botOf } as never) : null),
    }).statusFor(9, userId);

  beforeEach(() => {
    row = {
      ownerId: 1,
      status: 'final',
      startsAt: new Date(),
      linkState: 'none',
      discordGuildId: 'g',
      discordChannelId: 'c',
    };
    botOf = stub().resolves({
      tokenRejected: false,
      hasPostError: false,
      postError: null,
      endpointVerified: true,
    });
    publicUrl = 'https://iengineer.example';
    alerts = [];
  });

  it(`should send when Final with a channel and a usable bot ${TestTypes.UNIT}`, async () => {
    const result = await status();

    expect(result.off).to.equal(null);
    expect(result.channel).to.deep.equal({ guildId: 'g', channelId: 'c' });
    expect(result.unlinked).to.deep.equal([2]);
  });

  const reasons: [string, () => void][] = [
    ['no_channel', () => (row.discordChannelId = null)],
    ['no_bot', () => botOf.resolves(null)],
    ['token_rejected', () => botOf.resolves({ tokenRejected: true })],
    ['not_final', () => (row.status = 'signup_open')],
    ['completed', () => (row.status = 'completed')],
    ['no_start', () => (row.startsAt = null)],
  ];
  for (const [reason, arrange] of reasons) {
    it(`should say ${reason} ${TestTypes.UNIT}`, async () => {
      arrange();
      expect((await status()).off).to.equal(reason);
    });
  }

  it(`should say off while the server has Discord off ${TestTypes.UNIT}`, async () => {
    expect((await status(1, false)).off).to.equal('off');
  });

  it(`should say when the buttons cannot work ${TestTypes.UNIT}`, async () => {
    expect((await status()).buttons).to.equal('ok');
    botOf.resolves({ tokenRejected: false, postError: null, endpointVerified: false });
    expect((await status()).buttons).to.equal('unverified');
    publicUrl = null;
    expect((await status()).buttons).to.equal('no_public_url');
  });

  it(`should tell only the owner why a post failed ${TestTypes.UNIT}`, async () => {
    botOf.resolves({ tokenRejected: false, postError: 'Missing Access' });

    expect((await status(1)).postError).to.equal('Missing Access');
    expect((await status(2)).postError).to.equal(null);
  });

  it(`should list each sent, current alert with its acknowledgement ${TestTypes.UNIT}`, async () => {
    const at = new Date('2027-01-02T10:00:00Z');
    alerts = [
      { userId: 2, slots: [1], sentAt: at, ackedAt: null, replacedAt: at },
      { userId: 2, slots: [1], sentAt: at, ackedAt: at, replacedAt: null },
    ];

    expect((await status()).alerts).to.deep.equal([
      { userId: 2, slots: [1], acknowledgedAt: at.toISOString() },
    ]);
  });
});
