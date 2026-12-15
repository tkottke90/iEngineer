import type { SessionState, StrategySnapshot } from '@iracing-engineer/types';
import { cn } from '@/utilities/cn';
import { clock, heroFlags, mainFlag, milestones, PHASE_LABEL, weatherLine } from './session-bar.utils';

interface SessionBarProps {
  session: SessionState;
  /** The flag bits describe our car only while there is one. */
  hasHero: boolean;
  strategy: StrategySnapshot | null;
  class?: string;
}

/** The flag out now, the clock, flags shown to our car and the weather (Docs/Specs/race-control-session-bar.md). */
export function SessionBar({ session, hasHero, strategy, class: className }: SessionBarProps) {
  const flag = mainFlag(session);
  const flags = session.flags ?? 0;
  const time = clock(session, strategy);
  const ours = hasHero ? heroFlags(flags) : [];
  const weather = weatherLine(session.weather);
  const phase = PHASE_LABEL[session.sessionPhase];

  return (
    <section
      aria-label="Session"
      data-flag={flag.kind}
      class={cn('ht-plate flex flex-wrap items-center gap-x-5 gap-y-2 py-2.5', className)}
    >
      <span class="ht-flag" data-flag={flag.kind}>
        {flag.label}
      </span>
      {milestones(flags).map((m) => (
        <span key={m} class="text-xs font-bold tracking-widest whitespace-nowrap text-text-muted uppercase">
          {m}
        </span>
      ))}
      {time && (
        <span class="whitespace-nowrap" aria-label="Clock">
          <span class="text-xl font-bold tabular-nums">{time.value}</span>
          {time.unit && <span class="text-sm text-text-muted"> {time.unit}</span>}
          {time.extra && <span class="text-sm text-text-muted"> · {time.extra}</span>}
        </span>
      )}
      <span class="text-sm whitespace-nowrap text-text-muted">
        {[session.sessionType, phase].filter(Boolean).join(' · ')}
      </span>
      {ours.map((f) => (
        <span key={f.label} class="ht-flag" data-hero={f.kind}>
          {f.label}
        </span>
      ))}
      {weather && <span class="text-sm text-text-muted lg:ml-auto">{weather}</span>}
    </section>
  );
}
