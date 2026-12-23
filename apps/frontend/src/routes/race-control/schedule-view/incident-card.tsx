import type {
  ActualIncident,
  ScheduleActuals,
  ScheduleDetail,
  ScheduleForecast,
} from '@iracing-engineer/types';
import { incidentView, type IncidentFact, type IncidentTile } from './schedule-view.utils';

// The incident (Docs/Specs/schedule-incident-panel.md, after the mockup schedule-off-plan.html). The view picks which
// one (`shownIncident`) and shows it in Now and Next's place (Docs/Specs/schedule-incident-layout.md). Its cost is as of
// the last push; it does not count on the page's clock.

/** The mockup's light red for text on the red plate (`--incident-soft`, set on the panel in index.css). */
const SOFT_RED = 'text-(--incident-soft)';
const STRIPES =
  'bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--color-danger-500)_22%,transparent)_0_8px,color-mix(in_srgb,var(--color-danger-500)_8%,transparent)_8px_16px)]';

const CAPTION_TONE: Record<IncidentTile['tone'], string> = {
  muted: 'text-text-muted',
  good: 'text-brand-500',
};

const FACT_TONE: Record<IncidentFact['tone'], string> = {
  plain: '',
  warn: 'text-warning-500',
  alert: SOFT_RED,
};

export function IncidentCard({
  inc,
  actuals,
  forecast,
  d,
}: {
  inc: ActualIncident;
  actuals: ScheduleActuals;
  forecast: ScheduleForecast;
  d: Pick<ScheduleDetail, 'members'>;
}) {
  const v = incidentView(inc, actuals, forecast, d);
  return (
    <section
      aria-label="Incident"
      data-flag="red"
      data-tone="incident"
      class="ht-plate flex flex-col gap-3 p-4"
    >
      <h2 class={`ht-plate-title m-0 ${SOFT_RED}`}>
        {v.title ? `Incident · ${v.title}` : 'Incident'}
      </h2>
      <ul class="m-0 grid list-none grid-cols-2 gap-3 p-0 md:auto-cols-fr md:grid-flow-col">
        {v.tiles.map((t) => (
          <li
            key={t.label}
            aria-current={t.active ? 'step' : undefined}
            class={`flex min-w-0 flex-col gap-1 rounded-theme-sm border px-3.5 py-3 ${
              t.active ? `border-danger-500 ${STRIPES}` : 'border-(--incident-line)'
            }`}
          >
            <span
              class={`text-xs font-bold tracking-widest uppercase ${t.active ? SOFT_RED : 'text-text-muted'}`}
            >
              {t.label}
            </span>
            <span class="text-2xl font-bold tabular-nums">{t.value}</span>
            <span class={`text-xs ${t.active ? SOFT_RED : CAPTION_TONE[t.tone]}`}>{t.caption}</span>
          </li>
        ))}
      </ul>
      <div class="flex flex-wrap gap-x-7 gap-y-2 text-sm">
        {v.facts.map((f) => (
          <p key={f.lead} class="m-0">
            <strong class={FACT_TONE[f.tone]}>{f.lead}</strong>{' '}
            <span class="text-text-muted">{f.rest}</span>
          </p>
        ))}
      </div>
    </section>
  );
}
