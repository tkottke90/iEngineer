import type { CameraOutcome } from '@iracing-engineer/types';

/** Display helpers for the dashboard (pure; shared by server tests and the page). */

export function fmtFixed(v: number | null | undefined, digits = 1, unit = ''): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)}${unit}`;
}

export function fmtLitres(v: number | null | undefined, digits = 1): string {
  return fmtFixed(v, digits, ' L');
}

/** 92.345 → "1:32.345"; 3725 → "1:02:05". */
export function fmtLapTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0)
    return '—';
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

/** Seconds per lap with sign: "−0.12 s/lap" means getting faster. */
export function fmtTrend(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (Math.abs(v) < 0.005) return 'steady';
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} s/lap`;
}

export function fmtAge(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return 'no data';
  if (ms < 1000) return 'live';
  if (ms < 60_000) return `${(ms / 1000).toFixed(0)} s ago`;
  return `${Math.floor(ms / 60_000)} min ago`;
}

export function outcomeLabel(o: CameraOutcome): string {
  switch (o) {
    case 'applied':
      return 'Camera switched';
    case 'rejected':
      return 'Rejected by client';
    case 'unsupported':
      return 'Not supported on this client';
    case 'disabled':
      return 'Camera control is off on this client';
    case 'driving':
      return 'Driver is in the car';
    case 'error':
      return 'Client error';
    case 'invalid':
      return 'Invalid request';
    case 'not_connected':
      return 'No racing client';
    case 'not_delivered':
      return 'Not delivered';
    case 'timeout':
      return 'No response from client';
  }
}

export function outcomeTone(o: CameraOutcome): 'ok' | 'warn' | 'bad' {
  if (o === 'applied') return 'ok';
  if (o === 'unsupported' || o === 'not_connected' || o === 'invalid') return 'warn';
  if (o === 'disabled' || o === 'driving') return 'warn';
  return 'bad';
}
