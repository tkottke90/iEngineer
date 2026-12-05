import type Redis from 'ioredis';
import type { SessionEvent } from '@iracing-engineer/types';
import * as raceState from '../state/race-state.js';
import { publishEvent } from './event-bus.js';
import { logger } from '../logger.js';
import type { DriverInfo } from './session-processor.js';

/**
 * Applies `iracing:events:session` payloads to the race state. The session
 * key comes from `SessionTracker`; this class never derives identity itself.
 */
export class SessionEventProcessor {
  constructor(
    private readonly commandConn: Redis,
    private readonly seedField?: (drivers: DriverInfo[]) => void,
  ) {}

  async apply(event: SessionEvent, sessionKey: string | null): Promise<void> {
    const existing = raceState.getSnapshot().session;
    const prevPhase = existing?.sessionPhase ?? 'PreSession';

    if (!event.active || !sessionKey) {
      if (!existing) return;
      raceState.setSession({ ...existing, sessionPhase: 'PostRace', playerCarIdx: null });
      await publishEvent(
        {
          type: 'session:phase_change',
          sessionId: existing.sessionId,
          sessionTime: 0,
          lapNumber: 0,
          lapDistPct: 0,
          payload: { from: prevPhase, to: 'PostRace' },
        },
        this.commandConn,
        existing.sessionId,
        Date.now(),
      );
      logger.info('[hub] Session ended', { sessionKey: existing.sessionId });
      return;
    }

    const sameSession = existing?.sessionId === sessionKey;
    const playerCarIdx = event.player_car_idx ?? null;
    if (sameSession && existing.playerCarIdx !== null && existing.playerCarIdx !== playerCarIdx) {
      logger.warn('[hub] Hero carIdx changed during session', {
        from: existing.playerCarIdx,
        to: playerCarIdx,
      });
    }

    raceState.setSession({
      sessionId: sessionKey,
      trackName: event.track_name ?? (sameSession ? existing.trackName : 'Unknown'),
      trackLengthMeters: sameSession ? existing.trackLengthMeters : 0,
      sessionType: event.session_type ?? (sameSession ? existing.sessionType : 'Unknown'),
      sessionPhase: sameSession ? existing.sessionPhase : 'PreSession',
      lapsTotal: sameSession ? existing.lapsTotal : null,
      lapsRemaining: sameSession ? existing.lapsRemaining : null,
      timeRemaining: sameSession ? existing.timeRemaining : null,
      flags: sameSession ? existing.flags : 0,
      weather: sameSession
        ? existing.weather
        : { tempCelsius: 0, humidity: 0, windSpeedMs: 0, skies: 'Clear' },
      sessionStartWallClock: sameSession ? existing.sessionStartWallClock : event.ts,
      playerCarIdx,
    });

    if (event.drivers?.length && this.seedField) {
      this.seedField(
        event.drivers
          .filter((d) => !d.is_spectator && !d.is_pace_car)
          .map((d) => ({
            carIdx: d.car_idx,
            userName: d.user_name,
            carNumber: d.car_number,
            teamName: d.team_name,
            carClassID: d.car_class_id,
          })),
      );
    }

    if (!sameSession) {
      logger.info('[hub] Session started', {
        sessionKey,
        trackName: event.track_name,
        heroCarIdx: playerCarIdx,
      });
    }
  }
}
