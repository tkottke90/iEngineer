import type { ScheduleDetail } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { initials } from '@/routes/schedule/schedule.utils';

/** A member's initials in their colour, then their name; `Open` with nobody set. */
export function MemberName({
  d,
  userId,
  fallback,
}: {
  d: Pick<ScheduleDetail, 'members'>;
  userId: number | null;
  /** A name to show for someone not on the roster, such as the driver telemetry saw. */
  fallback?: string;
}) {
  const m = userId === null ? undefined : d.members.find((x) => x.userId === userId);
  const name = m?.name ?? fallback ?? (userId === null ? 'Open' : 'Someone');
  return (
    <span class="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        // Dark text on a member's (light) colour, light text on the grey of someone off the roster: 4.5:1 or more either
        // way (Docs/Specs/schedule-chip-contrast.md).
        class={`inline-flex h-6 min-w-8 items-center justify-center rounded-theme-sm px-1 text-xs font-bold ${
          m ? 'text-void' : 'text-text'
        }`}
        style={{ background: m?.colour ?? 'var(--color-border, #3a3a3a)' }}
      >
        {userId === null && !fallback ? '–' : initials(name)}
      </span>
      <span class={userId === null && !fallback ? 'text-text-muted' : ''}>{name}</span>
    </span>
  );
}

/** A value that must not break across lines at 390 px, such as `14:05 – 16:11` (Docs/Specs/schedule-phone.md §2). */
export function Nowrap({ children }: { children: ComponentChildren }) {
  return <span class="whitespace-nowrap">{children}</span>;
}
