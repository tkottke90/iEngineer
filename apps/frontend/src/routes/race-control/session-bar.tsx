import type { SessionState, StrategySnapshot } from '@iracing-engineer/types';
import { useComputed, type ReadonlySignal } from '@preact/signals';
import { cn } from '@/utilities/cn';
import {
  clock,
  heroFlags,
  mainFlag,
  milestones,
  PHASE_LABEL,
  weatherLine,
} from './session-bar.utils';

interface SessionBarProps {
  /** Null in the moment the session is gone and the view has not yet switched. */
  session: ReadonlySignal<SessionState | null>;
  /** The flag bits describe our car only while there is one. */
  hasHero: ReadonlySignal<boolean>;
  strategy: ReadonlySignal<StrategySnapshot | null>;
  class?: string;
}

/** The flag out now, the clock, flags shown to our car and the weather (Docs/Specs/race-control-session-bar.md). */
export function SessionBar({ session, hasHero, strategy, class: className }: SessionBarProps) {
  const flag = useComputed(() => (session.value ? mainFlag(session.value) : null));
  const flagKind = useComputed(() => flag.value?.kind);
  const flagLabel = useComputed(() => flag.value?.label ?? '');
  const flags = useComputed(() => session.value?.flags ?? 0);
  const time = useComputed(() => (session.value ? clock(session.value, strategy.value) : null));
  const hasClock = useComputed(() => time.value !== null);
  const clockValue = useComputed(() => time.value?.value ?? '');
  const unit = useComputed(() => time.value?.unit ?? '');
  const hasUnit = useComputed(() => Boolean(unit.value));
  const extra = useComputed(() => time.value?.extra ?? '');
  const hasExtra = useComputed(() => Boolean(extra.value));
  const typeAndPhase = useComputed(() => {
    const s = session.value;
    return s ? [s.sessionType, PHASE_LABEL[s.sessionPhase]].filter(Boolean).join(' · ') : '';
  });
  const weather = useComputed(() => weatherLine(session.value?.weather) ?? '');
  const hasWeather = useComputed(() => Boolean(weather.value));

  return (
    <section
      aria-label="Session"
      data-flag={flagKind}
      class={cn('ht-plate flex flex-wrap items-center gap-x-5 gap-y-2 py-2.5', className)}
    >
      <span class="ht-flag" data-flag={flagKind}>
        {flagLabel}
      </span>
      <Milestones flags={flags} />
      {hasClock.value && (
        <span class="whitespace-nowrap" aria-label="Clock">
          <span class="text-xl font-bold tabular-nums">{clockValue}</span>
          {hasUnit.value && <span class="text-sm text-text-muted"> {unit}</span>}
          {hasExtra.value && <span class="text-sm text-text-muted"> · {extra}</span>}
        </span>
      )}
      <span class="text-sm whitespace-nowrap text-text-muted">{typeAndPhase}</span>
      <HeroFlags flags={flags} hasHero={hasHero} />
      {hasWeather.value && <span class="text-sm text-text-muted lg:ml-auto">{weather}</span>}
    </section>
  );
}

function Milestones({ flags }: { flags: ReadonlySignal<number> }) {
  return (
    <>
      {milestones(flags.value).map((m) => (
        <span
          key={m}
          class="text-xs font-bold tracking-widest whitespace-nowrap text-text-muted uppercase"
        >
          {m}
        </span>
      ))}
    </>
  );
}

function HeroFlags({
  flags,
  hasHero,
}: {
  flags: ReadonlySignal<number>;
  hasHero: ReadonlySignal<boolean>;
}) {
  if (!hasHero.value) return null;
  return (
    <>
      {heroFlags(flags.value).map((f) => (
        <span key={f.label} class="ht-flag" data-hero={f.kind}>
          {f.label}
        </span>
      ))}
    </>
  );
}
