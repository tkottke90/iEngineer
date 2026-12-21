import { expect } from 'chai';
import { restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { LinkedSchedule } from '../../dao/schedules.dao.js';
import type { SessionContext } from '../session-context.js';
import { ScheduleLinks, teamCarOf, type ScheduleLinksDeps } from './schedule-links.js';

const OWNER = 1;
const BEN = 2;
const ANN = 3;
const RACE_DAY = Date.parse('2027-01-23T10:00:00Z');

const schedule = (over: Partial<LinkedSchedule> = {}): LinkedSchedule => ({
  id: 4,
  ownerId: OWNER,
  status: 'final',
  linkState: 'armed',
  sessionBase: null,
  carIdx: null,
  startsAt: new Date('2027-01-23T12:00:00Z'),
  durationMin: 1440,
  memberIds: [OWNER, BEN],
  ...over,
});

/** A live session of base 9001 that the owner's client (and others) feed. */
const context = (
  over: { key?: string; base?: string; clients?: string[]; drivers?: object[] } = {},
): SessionContext =>
  ({
    key: over.key ?? '9001:2',
    base: over.base ?? '9001',
    clients: () => over.clients ?? ['tom-pc'],
    telemetry: { sessionInfo: { drivers: over.drivers ?? [] } },
    sources: { carOf: (c: string) => (c === 'tom-pc' ? 7 : null) },
  }) as unknown as SessionContext;

describe('ScheduleLinks', () => {
  let transition: (t: { started: string | null; ended: string | null }, c: SessionContext) => void;
  let change: (reason: string, c: SessionContext) => void;
  let live: SessionContext[];
  let rows: Map<number, LinkedSchedule>;
  let deps: ScheduleLinksDeps & {
    schedules: { bindLink: SinonStub; setLinkCar: SinonStub };
    membership: { joinSchedule: SinonStub; release: SinonStub };
    dao: ScheduleLinksDeps['dao'] & { syncSchedule: SinonStub };
  };
  let links: ScheduleLinks;
  const settle = () => new Promise((r) => setTimeout(r, 0));

  const startWith = async (...schedules: LinkedSchedule[]) => {
    rows = new Map(schedules.map((s) => [s.id, s]));
    links = new ScheduleLinks(deps);
    await links.start();
  };

  beforeEach(() => {
    live = [context()];
    rows = new Map();
    deps = {
      registry: {
        onTransition: (l) => {
          transition = l as typeof transition;
          return () => {};
        },
        onChange: (l) => {
          change = l as typeof change;
          return () => {};
        },
        list: () => live,
      },
      owners: { ownerOf: (c: string) => (c === 'tom-pc' ? OWNER : c === 'ben-pc' ? BEN : null) },
      membership: { joinSchedule: stub().resolves(), release: stub().resolves() },
      schedules: {
        // The service writes the link; the stub writes the binder's copy of the row the same way.
        bindLink: stub().callsFake(async (id: number, base: string) => {
          rows.set(id, { ...rows.get(id)!, linkState: 'linked', sessionBase: base });
          return true;
        }),
        setLinkCar: stub().callsFake(async (id: number, _base: string, carIdx: number) => {
          rows.set(id, { ...rows.get(id)!, carIdx });
          return true;
        }),
      },
      dao: {
        linkedSchedules: async () => [...rows.values()],
        linkedSchedule: async (id) => rows.get(id) ?? null,
        iracingIdsOf: async () =>
          new Map([
            ['1001', OWNER],
            ['1002', BEN],
          ]),
        syncSchedule: stub().resolves(),
      },
      now: () => RACE_DAY,
      logger: { warn: stub(), info: stub(), error: stub(), debug: stub() } as never,
    };
  });

  afterEach(() => restore());

  describe('binding an armed link (L1)', () => {
    it(`should bind to the owner's session on race day, then grant the members ${TestTypes.ORCHESTRATION}`, async () => {
      await startWith(schedule());
      transition({ started: '9001:2', ended: null }, context());
      await settle();
      expect(deps.schedules.bindLink.firstCall.args).to.deep.equal([4, '9001']);
      expect(deps.dao.syncSchedule.lastCall.args).to.deep.equal([
        '9001',
        [
          { userId: OWNER, carIdx: 7 },
          { userId: BEN, carIdx: 7 },
        ],
      ]);
      expect(deps.membership.joinSchedule.args).to.deep.include(['9001:2', BEN, 7]);
    });

    it(`should leave it armed for a member's session, or one outside the window ${TestTypes.ORCHESTRATION}`, async () => {
      await startWith(schedule());
      transition({ started: '9001:2', ended: null }, context({ clients: ['ben-pc'] }));
      await settle();
      expect(deps.schedules.bindLink.called).to.equal(false);

      deps.now = () => Date.parse('2027-01-22T12:00:00Z');
      await startWith(schedule());
      transition({ started: '9001:2', ended: null }, context());
      await settle();
      expect(deps.schedules.bindLink.called).to.equal(false);
    });
  });

  describe('finding the car (L2)', () => {
    it(`should pick the car most members drive in ${TestTypes.UNIT}`, () => {
      const accounts = new Map([
        ['1001', OWNER],
        ['1002', BEN],
        ['1003', ANN],
      ]);
      const drivers = [
        { car_idx: 3, user_id: 1001 },
        { car_idx: 9, user_id: 1002 },
        { car_idx: 9, user_id: 1003 },
        { car_idx: 5, user_id: 4004 },
      ];
      expect(teamCarOf(drivers, accounts, OWNER)).to.equal(9);
      // A tie goes to the owner's car.
      expect(teamCarOf(drivers.slice(0, 2), accounts, OWNER)).to.equal(3);
      expect(teamCarOf([{ car_idx: 5, user_id: 4004 }], accounts, OWNER)).to.equal(null);
    });

    it(`should store the members' car from the drivers, else the owner's client's ${TestTypes.ORCHESTRATION}`, async () => {
      await startWith(schedule({ linkState: 'linked', sessionBase: '9001' }));
      change('session_event', context({ drivers: [{ car_idx: 11, user_id: 1002 }] }));
      await settle();
      expect(deps.schedules.setLinkCar.firstCall.args).to.deep.equal([4, '9001', 11]);

      await startWith(schedule({ linkState: 'linked', sessionBase: '9001' }));
      change('session_event', context({ drivers: [] }));
      await settle();
      expect(deps.schedules.setLinkCar.lastCall.args).to.deep.equal([4, '9001', 7]);
    });
  });

  describe('access (AS4)', () => {
    it(`should keep both schedules' members when two share a subsession ${TestTypes.ORCHESTRATION}`, async () => {
      await startWith(
        schedule({ id: 4, linkState: 'linked', sessionBase: '9001', carIdx: 7 }),
        schedule({ id: 5, linkState: 'linked', sessionBase: '9001', carIdx: 12, memberIds: [ANN] }),
      );
      await links.onScheduleChanged(5);
      expect(deps.dao.syncSchedule.lastCall.args[1]).to.deep.equal([
        { userId: OWNER, carIdx: 7 },
        { userId: BEN, carIdx: 7 },
        { userId: ANN, carIdx: 12 },
      ]);
    });

    it(`should take access away on unlink or removal, releasing the live hash ${TestTypes.ORCHESTRATION}`, async () => {
      await startWith(schedule({ linkState: 'linked', sessionBase: '9001', carIdx: 7 }));
      await links.onScheduleChanged(4);
      rows.set(4, { ...rows.get(4)!, memberIds: [OWNER] });
      await links.onScheduleChanged(4);
      expect(deps.membership.release.args).to.deep.equal([['9001:2', BEN]]);

      rows.delete(4);
      await links.onScheduleChanged(4);
      expect(deps.dao.syncSchedule.lastCall.args).to.deep.equal(['9001', []]);
      expect(deps.membership.release.lastCall.args).to.deep.equal(['9001:2', OWNER]);
    });

    it(`should resync what is live after a restart ${TestTypes.ORCHESTRATION}`, async () => {
      await startWith(schedule({ linkState: 'linked', sessionBase: '9001', carIdx: 7 }));
      await links.resyncLive();
      expect(deps.dao.syncSchedule.firstCall.args[0]).to.equal('9001');
      expect(deps.membership.joinSchedule.args).to.deep.include(['9001:2', OWNER, 7]);
    });
  });
});
