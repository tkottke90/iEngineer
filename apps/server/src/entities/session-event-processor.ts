import type { SessionEvent } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { RaceState } from './race-state.js';
import type { RaceEventPublisher } from './race-event-publisher.js';
import type { DriverInfo } from './session-processor.js';

/**
 * Applies `iracing:events:session` payloads to the race state. The session
 * key comes from `SessionTracker`; this class never derives identity itself.
 */
export class SessionEventProcessor {
  constructor(
    private readonly race: RaceState,
    private readonly events: RaceEventPublisher,
    private readonly logger: NamespacedLogger,
    private readonly seedField?: (drivers: DriverInfo[]) => void,
  ) {}

  async apply(event: SessionEvent, sessionKey: string | null): Promise<void> {
    const existing = this.race.getSnapshot().session;
    const prevPhase = existing?.sessionPhase ?? 'PreSession';

    if (!event.active || !sessionKey) {
      if (!existing) return;
      this.race.setSession({ ...existing, sessionPhase: 'PostRace', playerCarIdx: null });
      await this.events.publish(
        {
          type: 'session:phase_change',
          sessionId: existing.sessionId,
          sessionTime: null,
          lapNumber: null,
          lapDistPct: null,
          payload: { from: prevPhase, to: 'PostRace' },
        },
        existing.sessionId,
        Date.now(),
      );
      this.logger.info('Session ended', { sessionKey: existing.sessionId });
      return;
    }

    const sameSession = existing?.sessionId === sessionKey;
    const playerCarIdx = event.player_car_idx ?? null;
    if (sameSession && existing.playerCarIdx !== null && existing.playerCarIdx !== playerCarIdx) {
      this.logger.warn('Hero carIdx changed during session', {
        from: existing.playerCarIdx,
        to: playerCarIdx,
      });
    }

    this.race.setSession({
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
      this.logger.info('Session started', {
        sessionKey,
        trackName: event.track_name,
        heroCarIdx: playerCarIdx,
      });
    }
  }
}
