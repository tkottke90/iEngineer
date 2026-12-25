import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { Condition, ShotContent, TriggerMode } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { TriggerService, type Followed, type TriggerServiceOptions } from './trigger-service.js';

// Design: Docs/Specs/broadcast-triggers.md.

const JANE = { id: 7, groups: [] };
const PIT: ShotContent = {
  obs: { scene: 'Pit' },
  camera: { groupName: 'Pit Lane', car: { role: 'us' } },
};

const rule = (
  id: number,
  condition: Condition,
  over: { shotId?: number; mode?: TriggerMode; enabled?: boolean } = {},
) => ({
  id,
  position: id,
  name: `rule ${id}`,
  condition,
  shotId: 1,
  mode: 'switch' as TriggerMode,
  enabled: true,
  ...over,
});

describe('TriggerService', () => {
  let clock: SinonFakeTimers;
  let followed: Followed | null;
  let manualAt: number | null;
  let dao: Record<
    'listByUser' | 'add' | 'update' | 'setEnabled' | 'setPosition' | 'delete',
    SinonStub
  >;
  let take: SinonStub;
  let lineUp: SinonStub;
  let service: TriggerService;

  const car = (over: object = {}) => ({
    onPitRoad: false,
    trackSurface: 3,
    status: 'racing' as const,
    ...over,
  });
  const set = (observation: Partial<Followed['observation']>, over: Partial<Followed> = {}) => {
    followed = {
      base: '100',
      carIdx: 2,
      inCar: false,
      context: { allowed: ['cam'] } as never,
      observation: {
        car: car(),
        repairSeconds: 0,
        flags: 0,
        phase: 'Racing',
        precipitation: 0,
        declaredWet: false,
        ...observation,
      },
      ...over,
    };
  };
  const pit = { car: car({ onPitRoad: true }) };
  const tick = async (ms = 1500) => {
    for (let t = 0; t < ms; t += 250) {
      await clock.tickAsync(250);
      await service.tick();
    }
  };
  const armWith = async (...rules: ReturnType<typeof rule>[]) => {
    dao.listByUser.resolves(rules);
    set({});
    expect(await service.arm(JANE, true)).to.have.property('ok', true);
  };

  beforeEach(() => {
    clock = useFakeTimers({ now: 1_000_000 });
    manualAt = null;
    dao = {
      listByUser: stub().resolves([]),
      add: stub().resolves(),
      update: stub().resolves(true),
      setEnabled: stub().resolves(true),
      setPosition: stub().resolves(),
      delete: stub().resolves(true),
    };
    take = stub().resolves({ obs: { ok: true, reason: null }, camera: { ok: true, reason: null } });
    lineUp = stub();
    service = new TriggerService({
      dao,
      shots: {
        saved: async () => [{ id: 1, name: 'Pit stop', content: PIT }],
        take,
        lineUp,
        computersOf: async () => ({ obs: null, camera: null }),
        manualAt: () => manualAt,
        sceneDelay: async () => 0,
        setSceneDelay: stub().resolves({ ok: true, reason: null }),
      },
      follow: async () => followed,
      logger: { warn() {}, debug() {} },
    } as unknown as TriggerServiceOptions);
  });

  afterEach(() => {
    service.stop();
    restore();
  });

  it(`takes the rule's shot when its condition becomes true ${TestTypes.UNIT}`, async () => {
    await armWith(rule(1, { type: 'pit_enter' }));
    set(pit);
    await tick();

    assert.calledOnceWithExactly(take, 7, PIT, followed!.context, { auto: true });
    expect((await service.view(JANE)).last).to.include({ outcome: 'switched', ruleName: 'rule 1' });
  });

  it(`fires nothing for what is already true, or while off ${TestTypes.UNIT}`, async () => {
    dao.listByUser.resolves([rule(1, { type: 'pit_enter' })]);
    set(pit);
    await service.arm(JANE, true);
    await tick();
    await service.arm(JANE, false);
    set({});
    await tick();
    set(pit);
    await tick();

    assert.notCalled(take);
  });

  it(`lets only the highest of rules that fire together act ${TestTypes.UNIT}`, async () => {
    await armWith(
      rule(1, { type: 'pit_enter' }, { enabled: false }),
      rule(2, { type: 'pit_enter' }, { mode: 'line_up' }),
      rule(3, { type: 'pit_enter' }),
    );
    set(pit);
    await tick();

    assert.notCalled(take);
    expect(lineUp.lastCall.args[1]).to.include({ ruleName: 'rule 2' });
  });

  it(`only lines up just after the user chose something ${TestTypes.UNIT}`, async () => {
    await armWith(rule(1, { type: 'pit_enter' }));
    manualAt = Date.now();
    set(pit);
    await tick();

    assert.notCalled(take);
    expect((await service.view(JANE)).last).to.have.property('outcome', 'lined_up');
  });

  it(`switches only the scene while the camera's driver is in the car ${TestTypes.UNIT}`, async () => {
    await armWith(rule(1, { type: 'pit_enter' }));
    set(pit, { inCar: true });
    await tick();

    expect(take.firstCall.args[1]).to.deep.equal({ obs: PIT.obs, camera: null });
    set(pit);
    await tick();
    assert.calledOnce(take);
  });

  it(`keeps a repair's camera move until the driver steps out in the pits ${TestTypes.UNIT}`, async () => {
    await armWith(rule(1, { type: 'repairs', seconds: 30 }));
    set({ ...pit, repairSeconds: 90 }, { inCar: true });
    await tick();
    assert.calledOnce(take);

    set({ ...pit, repairSeconds: 70 });
    await tick();
    expect(take.secondCall.args[1]).to.deep.equal({ obs: null, camera: PIT.camera });
    await tick();
    assert.calledTwice(take);
  });

  it(`drops the waiting move when the car leaves pit road, or the user chooses ${TestTypes.UNIT}`, async () => {
    for (const drop of [() => set({}, { inCar: true }), () => service.manual(7)]) {
      await armWith(rule(1, { type: 'repairs', seconds: 30 }));
      set({ ...pit, repairSeconds: 90 }, { inCar: true });
      await tick();
      drop();
      await tick();
      take.resetHistory();
      set(pit);
      await tick();
      assert.notCalled(take);
      await service.arm(JANE, false);
    }
  });

  it(`switches itself off in another session, not through a disconnect ${TestTypes.UNIT}`, async () => {
    await armWith(rule(1, { type: 'pit_enter' }));
    followed = null;
    await tick();
    expect((await service.view(JANE)).armed).to.equal(true);

    set({}, { base: '200' });
    await tick();
    expect((await service.view(JANE)).armed).to.equal(false);
    expect(lineUp.lastCall.args).to.deep.equal([7, null]);
  });

  it(`marks rules with a deleted shot or no data ${TestTypes.UNIT}`, async () => {
    await armWith(rule(1, { type: 'pit_enter' }, { shotId: 9 }), rule(2, { type: 'wet' }));
    set({ declaredWet: null });

    const problems = (await service.view(JANE)).rules.map((r) => r.problem);
    expect(problems).to.deep.equal(['shot_deleted', 'no_data']);
  });

  it(`saves, moves and refuses rules ${TestTypes.UNIT}`, async () => {
    const input = { name: 'Pit', condition: { type: 'pit_enter' }, shotId: 1, mode: 'switch' };
    dao.listByUser.resolves([rule(1, { type: 'tow' }), rule(2, { type: 'white' })]);

    expect(await service.save(7, { rule: input })).to.have.property('ok', true);
    expect(dao.add.firstCall.args[1]).to.equal(3);
    expect(await service.save(7, { rule: { ...input, shotId: 9 } })).to.have.property('ok', false);
    await service.move(7, 2, true);
    expect(dao.setPosition.args).to.deep.equal([
      [7, 2, 0],
      [7, 1, 1],
    ]);
    dao.add.rejects(new Error('down'));
    expect(await service.save(7, { rule: input })).to.have.property('ok', false);
  });
});
