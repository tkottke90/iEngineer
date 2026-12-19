import {
  SessionFlags as F,
  type SessionPhase,
  type SessionState,
  type StrategySnapshot,
  type WeatherState,
} from '@iracing-engineer/types';
import { UNKNOWN } from './driver-view.utils';

// The session and flags bar: Docs/Specs/race-control-session-bar.md §2.

export type FlagKind = 'red' | 'checkered' | 'caution' | 'white' | 'yellow' | 'green' | 'none';

export const PHASE_LABEL: Record<SessionPhase, string> = {
  PreSession: 'Pre-session',
  Formation: 'Formation',
  Racing: 'Racing',
  Caution: 'Caution',
  PostRace: 'Finished',
};

/** The flag out now, the most serious first. A local yellow ranks under the white flag: it is not a full-course caution. */
export function mainFlag(session: SessionState): { kind: FlagKind; label: string } {
  const flags = session.flags ?? 0;
  if (flags & F.red) return { kind: 'red', label: 'Red flag' };
  if (flags & F.checkered) return { kind: 'checkered', label: 'Checkered' };
  if (flags & (F.caution | F.cautionWaving)) return { kind: 'caution', label: 'Caution' };
  if (flags & F.white) return { kind: 'white', label: 'White · last lap' };
  if (flags & (F.yellow | F.yellowWaving)) return { kind: 'yellow', label: 'Yellow · local' };
  // The phase machine can lag the bits by a frame, and some frames carry no bits at all.
  if (flags & F.green || session.sessionPhase === 'Racing')
    return { kind: 'green', label: 'Green' };
  if (session.sessionPhase === 'Caution') return { kind: 'caution', label: 'Caution' };
  return { kind: 'none', label: PHASE_LABEL[session.sessionPhase] ?? UNKNOWN };
}

const MILESTONES: Array<[number, string]> = [
  [F.oneLapToGreen, '1 to green'],
  [F.tenToGo, '10 to go'],
  [F.fiveToGo, '5 to go'],
  [F.crossed, 'Halfway'],
];

export function milestones(flags: number): string[] {
  return MILESTONES.filter(([bit]) => flags & bit).map(([, label]) => label);
}

export type HeroFlagKind = 'blue' | 'black' | 'meatball' | 'dq';

const HERO_FLAGS: Array<[number, HeroFlagKind, string]> = [
  [F.blue, 'blue', 'Blue flag'],
  [F.black, 'black', 'Black flag'],
  [F.furled, 'black', 'Black flag (warning)'],
  [F.repair, 'meatball', 'Meatball · repair'],
  [F.disqualify, 'dq', 'Disqualified'],
];

/** Flags shown to the player's car; the bits describe no other car. */
export function heroFlags(flags: number): Array<{ kind: HeroFlagKind; label: string }> {
  return HERO_FLAGS.filter(([bit]) => flags & bit).map(([, kind, label]) => ({ kind, label }));
}

/** `m:ss` under an hour, `h:mm:ss` from an hour; seconds floored. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export interface Clock {
  value: string;
  unit: string;
  extra: string | null;
}

/** Laps to go in a lap race; time left (and the estimated laps) in a timed one. Null once the race is over. */
export function clock(session: SessionState, strategy: StrategySnapshot | null): Clock | null {
  if (session.sessionPhase === 'PostRace') return null;
  const { lapsRemaining: laps, timeRemaining: time } = session;
  if (laps !== null && laps !== undefined) {
    return {
      value: String(laps),
      unit: laps === 1 ? 'lap to go' : 'laps to go',
      extra: time !== null && time !== undefined ? `${formatClock(time)} left` : null,
    };
  }
  if (time !== null && time !== undefined) {
    const estimate = strategy?.fuel.raceLapsRemaining ?? null;
    return {
      value: formatClock(time),
      unit: 'left',
      extra: estimate === null ? null : `~${estimate} laps`,
    };
  }
  return { value: UNKNOWN, unit: '', extra: null };
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** "Air 24°C · 50% · wind 2.0 m/s · Clear", without the parts that are not known. */
export function weatherLine(weather: WeatherState | null | undefined): string | null {
  if (!weather) return null;
  const parts: string[] = [];
  if (finite(weather.tempCelsius)) parts.push(`Air ${Math.round(weather.tempCelsius)}°C`);
  if (finite(weather.humidity)) parts.push(`${Math.round(weather.humidity * 100)}%`);
  if (finite(weather.windSpeedMs)) {
    const wind =
      weather.windSpeedMs < 10
        ? weather.windSpeedMs.toFixed(1)
        : String(Math.round(weather.windSpeedMs));
    parts.push(`wind ${wind} m/s`);
  }
  if (weather.skies) parts.push(weather.skies);
  return parts.length > 0 ? parts.join(' · ') : null;
}
