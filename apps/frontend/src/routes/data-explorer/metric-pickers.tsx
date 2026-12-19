import { useEffect, useRef } from 'preact/hooks';
import { INPUT } from '@/components/camera/camera-controls';
import {
  exploreSignals as defaultSignals,
  type ExploreSignal,
  type ExploreSignals,
} from '@/services/explore-live.service';
import type { EvalTarget, SessionTargets } from '@/services/metrics.service';
import { cn } from '@/utilities/cn';
import { sessionNames, type SessionSummary } from './explore-query.utils';

// The session and "For" pickers shared by the Metrics page and a metric's Field page
// (Docs/Specs/metric-field-values.md §1-2), and the URL parameters that hold them.

/** `?car=7` or `?driver=123` from the URL, else the caller's own car. */
export function parseTarget(url: Record<string, string | undefined>): EvalTarget {
  const car = Number(url.car);
  if (url.car !== undefined && Number.isInteger(car) && car >= 0) return { car };
  if (url.driver) return { driver: url.driver };
  return 'mine';
}

/** The URL parameters for a session and a target: none for the caller's car. */
export function targetParams(session: string | null, target: EvalTarget): string[] {
  const params = session ? [`session=${encodeURIComponent(session)}`] : [];
  if (target !== 'mine') {
    params.push(
      'car' in target ? `car=${target.car}` : `driver=${encodeURIComponent(target.driver)}`,
    );
  }
  return params;
}

const targetValue = (t: EvalTarget) =>
  t === 'mine' ? 'mine' : 'car' in t ? `car:${t.car}` : `driver:${t.driver}`;
function targetOf(value: string): EvalTarget {
  if (value.startsWith('car:')) return { car: Number(value.slice(4)) };
  if (value.startsWith('driver:')) return { driver: value.slice(7) };
  return 'mine';
}

/** "Session" and "For": the caller's sessions (live marked), and their car, the session's cars, or its drivers. */
export function SessionForPickers({
  sessions,
  liveKey,
  session,
  target,
  targets,
  onChange,
}: {
  sessions: readonly SessionSummary[];
  liveKey: string | null;
  session: string | null;
  target: EvalTarget;
  targets: SessionTargets | null;
  onChange: (session: string, target: EvalTarget) => void;
}) {
  const names = sessionNames(sessions);
  return (
    <>
      <label class="flex items-center gap-2 text-xs text-text-muted">
        Session
        <select
          aria-label="Session"
          class={cn(INPUT, 'w-auto')}
          value={session ?? ''}
          onChange={(e) => onChange(e.currentTarget.value, target)}
        >
          {sessions.map((s) => (
            <option key={s.sessionKey} value={s.sessionKey}>
              {names.get(s.sessionKey)}
              {s.sessionKey === liveKey ? ' (live)' : ''}
            </option>
          ))}
        </select>
      </label>
      <label class="flex items-center gap-2 text-xs text-text-muted">
        For
        <select
          aria-label="For"
          class={cn(INPUT, 'w-auto')}
          value={targetValue(target)}
          onChange={(e) => session && onChange(session, targetOf(e.currentTarget.value))}
        >
          <option value="mine">Your car</option>
          {targets && targets.cars.length > 0 && (
            <optgroup label="Cars">
              {targets.cars.map((c) => (
                <option key={c.carIdx} value={`car:${c.carIdx}`}>
                  {[c.carNumber ? `#${c.carNumber}` : `Car ${c.carIdx}`, c.teamName, c.carClassName]
                    .filter(Boolean)
                    .join(' · ')}
                </option>
              ))}
            </optgroup>
          )}
          {targets && targets.drivers.length > 0 && (
            <optgroup label="Drivers">
              {targets.drivers.map((d) => (
                <option key={d.driverId} value={`driver:${d.driverId}`}>
                  {d.driverName ?? d.driverId}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
    </>
  );
}

/** "● Live" while the values follow a live session. */
export function LiveMark() {
  return (
    <span role="status" class="flex items-center gap-1.5 text-xs text-text-muted">
      <span aria-hidden="true" class="text-success-500">
        ●
      </span>
      Live
    </span>
  );
}

/**
 * While `enabled`, hands the live session's `explore` signals to `onSignal`. A hidden tab passes none on, and when
 * shown again hands over a `joined` once if any came meanwhile.
 */
export function useLiveSignals(
  enabled: boolean,
  onSignal: (signal: ExploreSignal) => void,
  signals: ExploreSignals = defaultSignals,
  doc: Document = document,
): void {
  const handler = useRef(onSignal);
  handler.current = onSignal;
  useEffect(() => {
    if (!enabled) return;
    let missed: string | null = null;
    const hidden = () => doc.visibilityState === 'hidden';
    const leave = signals.subscribe((signal) => {
      if (hidden()) missed = signal.sessionKey;
      else handler.current(signal);
    });
    const onVisibility = () => {
      if (hidden() || missed === null) return;
      handler.current({ kind: 'joined', sessionKey: missed });
      missed = null;
    };
    doc.addEventListener('visibilitychange', onVisibility);
    return () => {
      leave();
      doc.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, signals, doc]);
}
