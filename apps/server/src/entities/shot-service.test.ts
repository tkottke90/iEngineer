import { expect } from 'chai';
import { assert, restore, stub, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { ShotContent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { ShotService, type ShotServiceOptions, type TakeContext } from './shot-service.js';

// Contract: Docs/Specs/contracts/shots.md.

const JANE = 7;
const car = (carIdx: number, carNumber: string, classPosition: number) =>
  ({ carIdx, carNumber, classPosition, position: classPosition, carClassId: 1 }) as never;

const CONTEXT = {
  allowed: ['cam'],
  race: { field: { 1: car(1, '12', 1), 2: car(2, '7', 2) }, hero: car(2, '7', 2) },
  session: {
    camera_groups: [
      { group_num: 3, group_name: 'TV1' },
      { group_num: 9, group_name: 'Pit Lane' },
    ],
    drivers: [{ car_number: '12' }, { car_number: '7' }],
  },
} as unknown as TakeContext;

const shot = (scene: string | null, groupName: string | null = null): ShotContent => ({
  obs: scene ? { scene } : null,
  camera: groupName ? { groupName, car: { role: 'us' } } : null,
});

describe('ShotService', () => {
  let clock: SinonFakeTimers;
  let onAir: string;
  let obsClients: { clientId: string; setup: object | null }[];
  let dao: Record<'listByUser' | 'save' | 'delete' | 'computers' | 'setComputers', SinonStub>;
  let switchScene: SinonStub;
  let switchCamera: SinonStub;
  let service: ShotService;

  beforeEach(() => {
    clock = useFakeTimers({ now: 1_000_000 });
    onAir = 'Racing';
    obsClients = [{ clientId: 'obs', setup: {} }];
    dao = {
      listByUser: stub().resolves([]),
      save: stub().resolves('saved'),
      delete: stub().resolves(true),
      computers: stub().resolves({ obs: null, camera: null }),
      setComputers: stub().resolves(),
    };
    switchScene = stub().callsFake(async (_user: number, req: { scene: string }) => {
      onAir = req.scene;
      return { outcome: 'applied', reason: null };
    });
    switchCamera = stub().resolves({ outcome: 'applied', reason: null });
    service = new ShotService({
      dao,
      obs: {
        viewFor: () => ({
          clients: obsClients.map((c) => ({
            ...c,
            online: true,
            state: { status: 'connected', currentScene: onAir },
          })),
          lastResult: null,
        }),
        switchScene,
      },
      camera: { switchCamera },
      logger: { warn() {} },
    } as unknown as ShotServiceOptions);
  });

  afterEach(() => {
    service.stop();
    restore();
  });

  const lastScene = () => switchScene.lastCall.args[1].scene;
  const lastGroup = () => switchCamera.lastCall.args[0].group;

  describe('take', () => {
    it(`sends both sides to the computers, by group name and role ${TestTypes.UNIT}`, async () => {
      const result = await service.take(JANE, shot('Pit', 'Pit Lane'), CONTEXT);

      expect(result).to.deep.equal({
        obs: { ok: true, reason: null },
        camera: { ok: true, reason: null },
      });
      assert.calledOnceWithExactly(switchScene, JANE, { clientId: 'obs', scene: 'Pit' });
      expect(switchCamera.firstCall.args[0]).to.deep.equal({
        targetClientId: 'cam',
        carNumber: '7',
        group: 9,
      });
    });

    it(`leaves a side that is not part of the shot alone ${TestTypes.UNIT}`, async () => {
      expect(await service.take(JANE, shot('Pit'), CONTEXT)).to.have.property('camera', null);
      assert.notCalled(switchCamera);
    });

    for (const [name, content, context, reason] of [
      ['no such camera', shot('Pit', 'Blimp'), CONTEXT, /no Blimp camera/],
      ['nobody in the car', shot('Pit', 'TV1'), { ...CONTEXT, allowed: [] }, /No camera computer/],
      ['two candidates', shot('Pit', 'TV1'), { ...CONTEXT, allowed: ['a', 'b'] }, /Choose which/],
    ] as const) {
      it(`fails the camera alone with ${name} ${TestTypes.UNIT}`, async () => {
        const result = await service.take(JANE, content, context);
        expect(result.obs).to.deep.equal({ ok: true, reason: null });
        expect(result.camera?.reason).to.match(reason);
        assert.notCalled(switchCamera);
      });
    }

    it(`fails the scene alone, with OBS's reason ${TestTypes.UNIT}`, async () => {
      switchScene.resolves({ outcome: 'invalid', reason: 'No such scene in OBS' });
      const result = await service.take(JANE, shot('Gone', 'TV1'), CONTEXT);
      expect(result.obs).to.deep.equal({ ok: false, reason: 'No such scene in OBS' });
      expect(result.camera?.ok).to.equal(true);
    });

    it(`works with the database down, using the only computers ${TestTypes.UNIT}`, async () => {
      dao.computers.returns(new Promise(() => {}));
      const taking = service.take(JANE, shot('Pit', 'TV1'), CONTEXT);
      await clock.tickAsync(2000);
      expect((await taking).obs?.ok).to.equal(true);
    });
  });

  describe('history and Back', () => {
    const view = () => service.view(JANE);

    it(`returns to what was on air, and back again ${TestTypes.UNIT}`, async () => {
      await service.take(JANE, shot(null, 'TV1'), CONTEXT);
      await service.take(JANE, shot('Pit', 'Pit Lane'), CONTEXT);

      await service.back(JANE, CONTEXT);
      expect([lastScene(), lastGroup()]).to.deep.equal(['Racing', 3]);
      await service.back(JANE, CONTEXT);
      expect([lastScene(), lastGroup()]).to.deep.equal(['Pit', 9]);
    });

    it(`leaves the camera alone when none had been chosen ${TestTypes.UNIT}`, async () => {
      await service.take(JANE, shot('Pit', 'Pit Lane'), CONTEXT);
      switchCamera.resetHistory();

      expect(await service.back(JANE, CONTEXT)).to.have.property('camera', null);
      expect(lastScene()).to.equal('Racing');
      assert.notCalled(switchCamera);
    });

    it(`records only the side that happened ${TestTypes.UNIT}`, async () => {
      switchCamera.resolves({ outcome: 'timeout', reason: null });
      await service.take(JANE, shot('Pit', 'TV1'), CONTEXT);
      await service.back(JANE, CONTEXT);
      expect(lastScene()).to.equal('Racing');
    });

    it(`counts a scene changed in OBS only once it has held 2 s ${TestTypes.UNIT}`, async () => {
      await view();
      onAir = 'Passing';
      service.tick();
      await clock.tickAsync(1000);
      onAir = 'Break';
      service.tick();
      expect((await view()).canGoBack).to.equal(false);

      await clock.tickAsync(2000);
      service.tick();
      expect((await view()).canGoBack).to.equal(true);
      await service.back(JANE, CONTEXT);
      expect(lastScene()).to.equal('Racing');
    });

    it(`counts direct switches on the chosen computers only ${TestTypes.UNIT}`, async () => {
      await view();
      await service.noteCamera(JANE, 'team-mate', { carNumber: '7', groupName: 'TV1' }, ['a', 'b']);
      await service.noteScene(JANE, 'other', 'Break');
      expect((await view()).canGoBack).to.equal(false);

      await service.noteScene(JANE, 'obs', 'Break');
      expect((await view()).canGoBack).to.equal(true);
    });

    it(`keeps 20 entries ${TestTypes.UNIT}`, async () => {
      for (let i = 0; i < 25; i++) await service.noteScene(JANE, 'obs', `S${i}`);
      const { users } = service as unknown as { users: Map<number, { history: unknown[] }> };
      expect(users.get(JANE)!.history).to.have.length(20);
    });
  });

  describe('saved shots and computers', () => {
    const content = shot('Pit');

    it(`refuses a bad name or an empty shot ${TestTypes.UNIT}`, async () => {
      expect((await service.save(JANE, { name: ' ', content })).ok).to.equal(false);
      expect((await service.save(JANE, { name: 'x'.repeat(41), content })).ok).to.equal(false);
      expect((await service.save(JANE, { name: 'a', content: shot(null) })).ok).to.equal(false);
      assert.notCalled(dao.save);
    });

    it(`stops at 50 new shots, but still replaces one ${TestTypes.UNIT}`, async () => {
      dao.listByUser.resolves(Array.from({ length: 50 }, (_, id) => ({ id, name: 'n', content })));
      expect((await service.save(JANE, { name: 'a', content })).reason).to.match(/50/);
      expect((await service.save(JANE, { id: 3, name: 'a', content })).ok).to.equal(true);
    });

    it(`says the database is down ${TestTypes.UNIT}`, async () => {
      dao.listByUser.rejects(new Error('down'));
      dao.save.rejects(new Error('down'));
      expect((await service.view(JANE)).savedError).to.match(/unavailable/);
      expect((await service.save(JANE, { id: 1, name: 'a', content })).reason).to.match(/unavail/);
    });

    it(`only accepts computers the user may use, and clears history ${TestTypes.UNIT}`, async () => {
      await service.take(JANE, shot('Pit'), CONTEXT);
      expect((await service.setComputers(JANE, { obs: 'theirs' }, [])).ok).to.equal(false);
      expect((await service.setComputers(JANE, { camera: 'far' }, ['cam'])).ok).to.equal(false);

      expect((await service.setComputers(JANE, { camera: 'cam' }, ['cam'])).ok).to.equal(true);
      expect((await service.view(JANE)).canGoBack).to.equal(false);
    });
  });
});
