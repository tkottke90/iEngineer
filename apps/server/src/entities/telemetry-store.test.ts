import { expect } from 'chai';
import type { LiveFrame, SessionEvent, SessionFrame } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { ClientFrames, TelemetryStore } from './telemetry-store.js';

// The store only holds references, so sentinel objects stand in for decoded frames.
const LIVE = { ts: 1, clientId: 'rig-1' } as LiveFrame;
const LIVE_LATER = { ts: 2, clientId: 'rig-1' } as LiveFrame;
const SESSION = { ts: 3, clientId: 'rig-1' } as SessionFrame;
const SESSION_INFO: SessionEvent = {
  active: true,
  ts: 4,
  client_id: 'rig-1',
  track_name: 'limerock',
  player_car_name: 'Mazda MX-5',
  player_car_idx: 0,
  session_type: 'Race',
  wall_clock_time: '12:00',
};

describe('TelemetryStore', () => {
  let store: TelemetryStore;
  let frames: ClientFrames;

  beforeEach(() => {
    store = new TelemetryStore();
    frames = new ClientFrames();
  });

  describe('initial state', () => {
    it(`should hold no clients when it is created ${TestTypes.UNIT}`, () => {
      expect(frames.clients.size).to.equal(0);
    });

    it(`should hold null for every input when it is created ${TestTypes.UNIT}`, () => {
      expect(store).to.include({
        iracingConnected: null,
        connectionChangedAt: null,
        sessionInfo: null,
        live: null,
        liveReceivedAt: null,
        session: null,
        sessionReceivedAt: null,
      });
    });
  });

  describe('ClientFrames#record', () => {
    it(`should create the client with null defaults plus the patch when the client is new ${TestTypes.UNIT}`, () => {
      frames.record('rig-1', { live: LIVE, liveReceivedAt: 100 }, 100);

      expect(frames.clients.get('rig-1')).to.deep.equal({
        live: LIVE,
        liveReceivedAt: 100,
        session: null,
        sessionReceivedAt: null,
        sessionInfo: null,
        iracingConnected: null,
        lastSeen: 100,
      });
    });

    it(`should keep earlier fields and apply the patch when the client exists ${TestTypes.UNIT}`, () => {
      frames.record('rig-1', { live: LIVE, liveReceivedAt: 100 }, 100);

      frames.record('rig-1', { session: SESSION, sessionReceivedAt: 200 }, 200);

      expect(frames.clients.get('rig-1')).to.deep.equal({
        live: LIVE,
        liveReceivedAt: 100,
        session: SESSION,
        sessionReceivedAt: 200,
        sessionInfo: null,
        iracingConnected: null,
        lastSeen: 200,
      });
    });

    it(`should replace a field when the patch carries a newer value ${TestTypes.UNIT}`, () => {
      frames.record('rig-1', { live: LIVE, liveReceivedAt: 100 }, 100);

      frames.record('rig-1', { live: LIVE_LATER, liveReceivedAt: 150 }, 150);

      expect(frames.clients.get('rig-1')).to.include({ live: LIVE_LATER, liveReceivedAt: 150 });
    });

    it(`should clear a field when the patch sets it to null ${TestTypes.UNIT}`, () => {
      frames.record('rig-1', { sessionInfo: SESSION_INFO }, 100);

      frames.record('rig-1', { sessionInfo: null }, 200);

      expect(frames.clients.get('rig-1')?.sessionInfo).to.equal(null);
    });

    it(`should only move lastSeen when the patch is empty ${TestTypes.UNIT}`, () => {
      frames.record('rig-1', { iracingConnected: true }, 100);

      frames.record('rig-1', {}, 300);

      expect(frames.clients.get('rig-1')).to.include({ iracingConnected: true, lastSeen: 300 });
    });

    it(`should keep each client separate when several clients are recorded ${TestTypes.UNIT}`, () => {
      frames.record('rig-1', { iracingConnected: true }, 100);

      frames.record('rig-2', { iracingConnected: false }, 200);

      expect(frames.clients.get('rig-1')).to.include({ iracingConnected: true, lastSeen: 100 });
      expect(frames.clients.get('rig-2')).to.include({ iracingConnected: false, lastSeen: 200 });
    });

    it(`should leave the accepted-client fields untouched when a client is recorded ${TestTypes.UNIT}`, () => {
      frames.record(
        'rig-1',
        { live: LIVE, liveReceivedAt: 100, sessionInfo: SESSION_INFO, iracingConnected: true },
        100,
      );

      expect(store).to.include({
        live: null,
        liveReceivedAt: null,
        sessionInfo: null,
        iracingConnected: null,
      });
    });
  });

  describe('#setLive', () => {
    it(`should store the frame and its receive time ${TestTypes.UNIT}`, () => {
      store.setLive(LIVE, 100);

      expect(store).to.include({ live: LIVE, liveReceivedAt: 100 });
    });

    it(`should replace the previous frame when a newer frame is set ${TestTypes.UNIT}`, () => {
      store.setLive(LIVE, 100);

      store.setLive(LIVE_LATER, 150);

      expect(store).to.include({ live: LIVE_LATER, liveReceivedAt: 150 });
    });

    it(`should leave the session frame untouched ${TestTypes.UNIT}`, () => {
      store.setSessionFrame(SESSION, 50);

      store.setLive(LIVE, 100);

      expect(store).to.include({ session: SESSION, sessionReceivedAt: 50 });
    });
  });

  describe('#freshLive', () => {
    it(`should return null when no live frame has arrived ${TestTypes.UNIT}`, () => {
      expect(store.freshLive(10_000)).to.equal(null);
    });

    it(`should return the live frame when it arrived in the same millisecond as now ${TestTypes.UNIT}`, () => {
      store.setLive(LIVE, 10_000);

      expect(store.freshLive(10_000)).to.equal(LIVE);
    });

    it(`should return the live frame when it arrived exactly 2000 ms before now ${TestTypes.UNIT}`, () => {
      store.setLive(LIVE, 8_000);

      expect(store.freshLive(10_000)).to.equal(LIVE);
    });

    it(`should return null when the live frame arrived 2001 ms before now ${TestTypes.UNIT}`, () => {
      store.setLive(LIVE, 7_999);

      expect(store.freshLive(10_000)).to.equal(null);
    });
  });

  describe('#setSessionFrame', () => {
    it(`should store the frame and its receive time ${TestTypes.UNIT}`, () => {
      store.setSessionFrame(SESSION, 200);

      expect(store).to.include({ session: SESSION, sessionReceivedAt: 200 });
    });

    it(`should leave the live frame untouched ${TestTypes.UNIT}`, () => {
      store.setLive(LIVE, 100);

      store.setSessionFrame(SESSION, 200);

      expect(store).to.include({ live: LIVE, liveReceivedAt: 100 });
    });
  });

  describe('#setSessionInfo', () => {
    it(`should store the session info when it is given an event ${TestTypes.UNIT}`, () => {
      store.setSessionInfo(SESSION_INFO);

      expect(store.sessionInfo).to.equal(SESSION_INFO);
    });

    it(`should clear the session info when it is given null ${TestTypes.UNIT}`, () => {
      store.setSessionInfo(SESSION_INFO);

      store.setSessionInfo(null);

      expect(store.sessionInfo).to.equal(null);
    });
  });

  describe('#setConnection', () => {
    it(`should store connected and the change time when iRacing connects ${TestTypes.UNIT}`, () => {
      store.setConnection(true, 500);

      expect(store).to.include({ iracingConnected: true, connectionChangedAt: 500 });
    });

    it(`should store disconnected and the change time when iRacing disconnects ${TestTypes.UNIT}`, () => {
      store.setConnection(true, 500);

      store.setConnection(false, 600);

      expect(store).to.include({ iracingConnected: false, connectionChangedAt: 600 });
    });
  });
});
