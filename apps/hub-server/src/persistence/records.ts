import type { LapRecord, PitStopRecord } from '@iracing-engineer/types';

export interface SessionStartRecord {
  kind: 'session_start';
  sessionKey: string;
  startedAt: number;
  subSessionId: number | null;
  sessionId: number | null;
  sessionNum: number | null;
  trackName: string | null;
  carName: string | null;
  sessionType: string | null;
}

export interface SessionEndRecord {
  kind: 'session_end';
  sessionKey: string;
  endedAt: number;
}

export interface TelemetrySample {
  sessionKey: string;
  ts: number;
  sessionTime: number | null;
  lap: number | null;
  lapDistPct: number | null;
  speed: number | null;
  gear: number | null;
  rpm: number | null;
  throttle: number | null;
  brake: number | null;
  fuelLevel: number | null;
  onPitRoad: boolean | null;
}

export type PersistRecord =
  | SessionStartRecord
  | SessionEndRecord
  | { kind: 'lap'; record: LapRecord }
  | { kind: 'pit_stop'; record: PitStopRecord }
  | { kind: 'sample'; sample: TelemetrySample };

/** Records that mark session structure — never dropped before samples. */
export function isBoundary(r: PersistRecord): boolean {
  return r.kind !== 'sample';
}
