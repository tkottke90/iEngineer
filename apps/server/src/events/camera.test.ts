import { expect } from 'chai';
import {
  assert,
  createStubInstance,
  restore,
  stub,
  type SinonStub,
  type SinonStubbedInstance,
} from 'sinon';
import type { WebSocket } from 'ws';
import type { Application } from 'express';
import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { CameraActionResult, ClientPresence, SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CameraService } from '../entities/camera-service.js';
import type { WSHandlerFn, WSRequest } from '../entities/websocket-server.js';
import type { UserDTO } from '../dto/users.dto.js';
import { cameraStatus, createCameraEvents } from './camera.js';

// Sentinels: the events only pass these through.
const PRESENCES = [{ clientId: 'c1' }, { clientId: 'c2' }] as unknown as ClientPresence[];
const VIEW = { sessionKey: '77:0', carIdx: 3 };
const LAST_COMMAND = { id: 'last', outcome: 'applied' } as unknown as CameraActionResult;
const RESULT = {
  id: '6f1d9c1e-2f7a-4f43-9a8e-2b8f3f4b8c11',
  outcome: 'applied',
  reason: null,
  targetClientId: 'c1',
  carNumber: '007',
  group: 9,
  camera: 0,
  at: 1797098400000,
} as CameraActionResult;
const USER = { id: 7, sub: 'user-sub' } as unknown as UserDTO;
const SOCKET = {} as WebSocket;

function createCamera() {
  const camera = createStubInstance(CameraService);
  camera.getPresences.returns(PRESENCES);
  camera.lastCommandOf.returns(LAST_COMMAND);
  camera.switchCamera.resolves(RESULT);
  return camera;
}

/** The socket views car 3, whose only client is c1. */
let viewOf: SinonStub;
let clientsIn: SinonStub;

/** The viewed session's info, which validates a command. */
const SESSION_INFO = {
  active: true,
  ts: 1,
  client_id: 'c1',
  track_name: 'Okayama',
  camera_groups: [],
} as unknown as SessionEvent;

function appWith(camera: SinonStubbedInstance<CameraService>): Application {
  return {
    camera,
    liveViewers: { viewOf },
    sessionMembership: { clientsIn },
    sessions: {
      get: (key: string) => (key === '77:0' ? { telemetry: { sessionInfo: SESSION_INFO } } : null),
    },
  } as unknown as Application;
}

function createRequest(
  event: string,
  payload: Record<string, unknown>,
  user: UserDTO | undefined,
): WSRequest {
  return {
    reqId: 'b9a3b3c4-6a3f-4d61-9a0e-0d8e2f1c7a55',
    payload: { type: `camera:${event}`, ...payload },
    isBinary: false,
    config: {} as ConfigManager,
    logger: {} as NamespacedLogger,
    event: `camera:${event}`,
    user: stub().resolves(user),
  };
}

function handlerFor(camera: SinonStubbedInstance<CameraService>, event: string): WSHandlerFn {
  return createCameraEvents(appWith(camera)).getEvents().get(event)!;
}

function send(camera: SinonStubbedInstance<CameraService>, req: WSRequest) {
  return handlerFor(camera, req.event.replace('camera:', '')).call(SOCKET, req);
}

beforeEach(() => {
  viewOf = stub().returns(VIEW);
  clientsIn = stub().returns(['c1']);
});

describe('cameraStatus', () => {
  afterEach(() => {
    restore();
  });

  it(`should give the viewed car's clients and their last command ${TestTypes.ORCHESTRATION}`, () => {
    const camera = createCamera();

    expect(cameraStatus(appWith(camera), SOCKET)).to.deep.equal({
      presences: [PRESENCES[0]],
      lastCommand: LAST_COMMAND,
    });
    assert.calledOnceWithExactly(clientsIn, '77:0', 3);
    assert.calledOnceWithExactly(camera.lastCommandOf, ['c1']);
  });

  it(`should give a parked socket no clients ${TestTypes.ORCHESTRATION}`, () => {
    viewOf.returns(null);
    const camera = createCamera();

    expect(cameraStatus(appWith(camera), SOCKET).presences).to.deep.equal([]);
  });
});

describe('createCameraEvents', () => {
  let camera: SinonStubbedInstance<CameraService>;

  beforeEach(() => {
    camera = createCamera();
  });

  afterEach(() => {
    restore();
  });

  it(`should register exactly the current, set and ui events ${TestTypes.ORCHESTRATION}`, () => {
    const events = createCameraEvents(appWith(camera)).getEvents();

    expect(Array.from(events.keys())).to.deep.equal(['current', 'set', 'ui']);
  });

  describe('current', () => {
    it(`should reply with the presences and last command in details ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(camera, createRequest('current', {}, undefined));

      expect(reply).to.deep.equal({
        details: { presences: [PRESENCES[0]], lastCommand: LAST_COMMAND },
      });
    });

    it(`should answer an anonymous socket without looking up the user ${TestTypes.ORCHESTRATION}`, async () => {
      const req = createRequest('current', {}, undefined);

      await send(camera, req);

      assert.notCalled(req.user as ReturnType<typeof stub>);
    });

    it(`should not switch the camera ${TestTypes.ORCHESTRATION}`, async () => {
      await send(camera, createRequest('current', {}, USER));

      assert.notCalled(camera.switchCamera);
    });
  });

  describe('set', () => {
    it(`should reply unauthorized and not switch the camera when no user is signed in ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(
        camera,
        createRequest('set', { details: { carNumber: '007', group: 9 } }, undefined),
      );

      expect(reply).to.deep.equal({
        type: 'system:error:unauthorized',
        message: 'Sign in to switch cameras',
      });
      assert.notCalled(camera.switchCamera);
    });

    it(`should reply unauthorized rather than invalid-message when neither a user nor details are given ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(camera, createRequest('set', {}, undefined));

      expect(reply).to.include({ type: 'system:error:unauthorized' });
    });

    it(`should reply invalid-message and not switch the camera when details are missing ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(camera, createRequest('set', {}, USER));

      expect(reply).to.include({
        type: 'system:error:invalid-message',
        message: 'camera:set needs the request in details',
      });
      expect(reply).to.have.property('details').that.is.an('object');
      assert.notCalled(camera.switchCamera);
    });

    it(`should reply invalid-message when details is a string ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(camera, createRequest('set', { details: '007' }, USER));

      expect(reply).to.include({ type: 'system:error:invalid-message' });
      assert.notCalled(camera.switchCamera);
    });

    it(`should reply invalid-message when details is null ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(camera, createRequest('set', { details: null }, USER));

      expect(reply).to.include({ type: 'system:error:invalid-message' });
      assert.notCalled(camera.switchCamera);
    });

    it(`should reply invalid-message when details is an array ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(
        camera,
        createRequest('set', { details: [{ carNumber: '007', group: 9 }] }, USER),
      );

      expect(reply).to.include({ type: 'system:error:invalid-message' });
      assert.notCalled(camera.switchCamera);
    });

    it(`should pass the details to switchCamera when a user is signed in ${TestTypes.ORCHESTRATION}`, async () => {
      const details = { carNumber: '007', group: 9, camera: 0, targetClientId: 'c1' };

      await send(camera, createRequest('set', { details }, USER));

      assert.calledOnceWithExactly(camera.switchCamera, details, ['c1'], SESSION_INFO);
    });

    it(`should refuse a parked socket without asking the service ${TestTypes.ORCHESTRATION}`, async () => {
      viewOf.returns(null);

      const reply = (await send(
        camera,
        createRequest(
          'set',
          { details: { carNumber: '007', group: 9, targetClientId: 'c2' } },
          USER,
        ),
      )) as { details: CameraActionResult };

      expect(reply.details).to.include({
        outcome: 'invalid',
        reason: 'No live session for you',
        targetClientId: 'c2',
        carNumber: '007',
      });
      assert.notCalled(camera.switchCamera);
    });

    it(`should leave field validation to switchCamera when details is an object with bad fields ${TestTypes.ORCHESTRATION}`, async () => {
      await send(camera, createRequest('set', { details: { carNumber: '7a' } }, USER));

      assert.calledOnceWithExactly(camera.switchCamera, { carNumber: '7a' }, ['c1'], SESSION_INFO);
    });

    it(`should reply with the switch result in details ${TestTypes.ORCHESTRATION}`, async () => {
      const reply = await send(
        camera,
        createRequest('set', { details: { carNumber: '007', group: 9 } }, USER),
      );

      expect(reply).to.deep.equal({ details: RESULT });
    });

    it(`should reject with the service's error when switchCamera rejects ${TestTypes.ORCHESTRATION}`, async () => {
      const failure = new Error('boom');
      camera.switchCamera.rejects(failure);

      const result = await Promise.resolve(
        send(camera, createRequest('set', { details: { carNumber: '007', group: 9 } }, USER)),
      ).catch((err: unknown) => err);

      expect(result).to.equal(failure);
    });
  });
});
