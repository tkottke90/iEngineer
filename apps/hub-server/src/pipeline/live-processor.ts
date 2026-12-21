import type Redis from 'ioredis';
import type { LiveFrame } from '@iracing-engineer/types';
import * as raceState from '../state/race-state.js';
import { publishEvent } from './event-bus.js';

const G_MS2 = 9.80665;
const INCIDENT_LONG_ACCEL_G = 3.0;
const INCIDENT_SPEED_DROP_MS = 20;
const INCIDENT_WINDOW_S = 0.5;

/**
 * Per-frame checks on the 60 Hz live stream: hero incident detection
 * (|LongAccel| > 3 g followed by a > 20 m/s speed drop within 0.5 s), and tows.
 * Runs on every frame as it arrives — no resampling.
 */
export class LiveProcessor {
  private incidentSpikeTime: number | null = null;
  private incidentSpikeSpeed: number | null = null;
  /** The last tow time seen, to find a tow's start and end. */
  private towS: number | null = null;

  constructor(
    private readonly commandConn: Redis,
    private readonly eventCallback?: (type: string) => void,
  ) {}

  /** A new session: forgets every check's state. */
  reset(): void {
    this.clearIncident();
    this.towS = null;
  }

  private clearIncident(): void {
    this.incidentSpikeTime = null;
    this.incidentSpikeSpeed = null;
  }

  /**
   * A tow (Docs/Specs/schedule-actuals.md §2): the game's tow time rising above 0 starts one and its return ends it.
   * Read before the incident check, which needs fields a tow can leave out. The hub keeps no race events, so it only
   * goes to Redis.
   */
  private trackTow(frame: LiveFrame): void {
    const towS = frame.playerCarTowTime;
    const towing = towS !== null && towS > 0;
    const was = this.towS !== null && this.towS > 0;
    const previous = this.towS;
    this.towS = towS;
    if (towing === was) return;
    const sessionId = raceState.getSnapshot().session?.sessionId ?? '';
    publishEvent(
      {
        type: 'hero:tow',
        sessionId,
        sessionTime: frame.sessionTime ?? 0,
        lapNumber: frame.lapCompleted ?? 0,
        lapDistPct: frame.lapDistPct ?? 0,
        payload: {
          carIdx: frame.playerCarIdx,
          towS: towing ? towS : previous,
          phase: towing ? 'start' : 'end',
        },
      },
      this.commandConn,
      sessionId,
      Date.now(),
    ).catch(() => {});
  }

  onFrame(frame: LiveFrame): void {
    this.trackTow(frame);
    const { longAccel, speed, sessionTime } = frame;
    if (longAccel === null || speed === null || sessionTime === null) return;

    // iRacing reports LongAccel in m/s².
    const longAccelG = Math.abs(longAccel) / G_MS2;
    if (longAccelG > INCIDENT_LONG_ACCEL_G && this.incidentSpikeTime === null) {
      this.incidentSpikeTime = sessionTime;
      this.incidentSpikeSpeed = speed;
      return;
    }
    if (this.incidentSpikeTime === null || this.incidentSpikeSpeed === null) return;

    const elapsed = sessionTime - this.incidentSpikeTime;
    const speedDrop = this.incidentSpikeSpeed - speed;
    if (elapsed <= INCIDENT_WINDOW_S && speedDrop > INCIDENT_SPEED_DROP_MS) {
      this.eventCallback?.('hero:incident');
      const sessionId = raceState.getSnapshot().session?.sessionId ?? '';
      publishEvent(
        {
          type: 'hero:incident',
          sessionId,
          sessionTime,
          lapNumber: frame.lapCompleted ?? 0,
          lapDistPct: frame.lapDistPct ?? 0,
          payload: { longAccel, speedDrop, sessionTime },
        },
        this.commandConn,
        sessionId,
        Date.now(),
      ).catch(() => {});
      this.clearIncident();
    } else if (elapsed > INCIDENT_WINDOW_S) {
      this.clearIncident();
    }
  }
}
