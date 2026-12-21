import type { ScheduleDetail } from '@iracing-engineer/types';
import { KEY } from '@/components/camera/camera-controls';
import type { WaysToAdjust } from '@/models/ways-to-adjust.model';
import { Panel } from '@/routes/schedule/setup-panels';
import { suggestionRows } from './schedule-view.utils';

// The ways to adjust an off-plan schedule (Docs/Specs/schedule-adjust-view.md §2.3, A10–A13): one card each, the
// default first, saying what it does; Preview shows it on the page, Apply makes it the plan.

// A race-day action on a phone (M6): at least 40 px to tap below md.
const ACTION = `${KEY} min-h-10 md:min-h-0`;

export function WaysToAdjustPanel({ adjust, d }: { adjust: WaysToAdjust; d: ScheduleDetail }) {
  const suggestions = adjust.suggestions.value;
  if (suggestions.length === 0) return null;
  const previewing = adjust.previewing.value?.kind;
  const error = adjust.error.value;
  const applying = adjust.applying.value;
  return (
    <Panel title="Ways to adjust">
      <p class="m-0 text-sm text-text-muted">
        Each says what it does to the slots, availability and the laps. Nothing changes until you
        apply one.
      </p>
      <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {suggestions.map((s) => (
          <article
            key={s.kind}
            aria-label={s.title}
            class={`flex flex-col gap-2 rounded-theme border p-3 text-sm ${
              previewing === s.kind ? 'border-brand-500' : 'border-border'
            }`}
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="m-0 text-base font-bold">{s.title}</h3>
              <span class="ht-tag" data-state={s.isDefault ? 'on' : 'off'}>
                {s.isDefault ? 'Default · if nobody decides' : 'Alternative'}
              </span>
            </div>
            <dl class="m-0 flex flex-col">
              {suggestionRows(s, d).map((r) => (
                <div key={r.label} class="flex justify-between gap-3 border-t border-border py-1">
                  <dt class="text-text-muted">{r.label}</dt>
                  <dd class="m-0 text-right">{r.value}</dd>
                </div>
              ))}
            </dl>
            <div class="mt-auto flex gap-2">
              <button
                type="button"
                class={`${ACTION} flex-1`}
                aria-pressed={previewing === s.kind}
                onClick={() => adjust.preview(s.kind)}
              >
                Preview
              </button>
              {adjust.canApply.value && (
                <button
                  type="button"
                  class={`${ACTION} flex-1`}
                  disabled={applying}
                  onClick={() => void adjust.apply(s.kind)}
                >
                  {applying ? 'Applying…' : 'Apply'}
                </button>
              )}
            </div>
            {error?.kind === s.kind && (
              <p role="alert" class="m-0 text-xs text-danger-500">
                {error.message}
              </p>
            )}
          </article>
        ))}
      </div>
    </Panel>
  );
}
