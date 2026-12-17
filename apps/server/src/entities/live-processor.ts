import type { LiveFrame } from '@iracing-engineer/types';
import type { RaceState } from './race-state.js';
import type { RaceEventPublisher } from './race-event-publisher.js';

const G_MS2 = 9.80665;
const INCIDENT_LONG_ACCEL_G = 3.0;
const INCIDENT_SPEED_DROP_MS = 20;
const INCIDENT_WINDOW_S = 0.5;

/**
 * Per-frame checks on one car's 60 Hz live stream. Currently: hero incident
 * detection (|LongAccel| > 3 g followed by a > 20 m/s speed drop within 0.5 s).
 * Runs on every frame as it arrives — no resampling.
 */
export class LiveProcessor {
  private incidentSpikeTime: number | null = null;
  private incidentSpikeSpeed: number | null = null;

  constructor(
    private readonly race: RaceState,
    private readonly events: RaceEventPublisher,
    /** The car whose frames these are. */
    private readonly carIdx: number | null = null,
    private readonly eventCallback?: (type: string) => void,
  ) {}

  reset(): void {
    this.incidentSpikeTime = null;
    this.incidentSpikeSpeed = null;
  }

  onFrame(frame: LiveFrame): void {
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
      // With no session there is no event ring to put it in (Docs/Specs/pipeline-flagged-items.md).
      const sessionId = this.race.getSnapshot().session?.sessionId;
      if (sessionId) {
        this.events
          .publish(
            {
              type: 'hero:incident',
              sessionId,
              carIdx: this.carIdx,
              sessionTime,
              lapNumber: frame.lapCompleted ?? null,
              lapDistPct: frame.lapDistPct ?? null,
              payload: { longAccel, speedDrop, sessionTime },
            },
            sessionId,
            Date.now(),
          )
          .catch(() => {});
      }
      this.reset();
    } else if (elapsed > INCIDENT_WINDOW_S) {
      this.reset();
    }
  }
}
