import type { ScheduleDetail } from '@iracing-engineer/types';
import { TOUCH_KEY } from '@/components/camera/camera-controls';
import type { WaysToAdjust } from '@/models/ways-to-adjust.model';
import { Panel } from '@/routes/schedule/setup-panels';
import { suggestionRows } from './schedule-view.utils';

// The ways to adjust an off-plan schedule (Docs/Specs/schedule-adjust-view.md §2.3, A10–A13): one card each, the
// default first, saying what it does; Preview shows it on the page, Apply makes it the plan. The cards are a radio group
// (Docs/Specs/schedule-incident-panel.md §10): one is always selected, the default at first, and its card and its
// Preview key show it.

// Written out whole, since Tailwind only builds the classes it finds in the source. Both cards keep a 2 px border, so
// selecting one moves nothing.
const CARD = 'flex flex-col gap-2 rounded-theme border-2 p-3 text-sm';
const CARD_PLAIN = 'border-border';
const CARD_SELECTED =
  'border-brand-500 bg-[color-mix(in_srgb,var(--color-brand-500)_10%,transparent)]';

export function WaysToAdjustPanel({ adjust, d }: { adjust: WaysToAdjust; d: ScheduleDetail }) {
  const suggestions = adjust.suggestions.value;
  if (suggestions.length === 0) return null;
  const selected = adjust.selected.value;
  const error = adjust.error.value;
  const applying = adjust.applying.value;
  return (
    <Panel title="Ways to adjust">
      <p class="m-0 text-sm text-text-muted">
        Each says what it does to the slots, availability and the laps. Nothing changes until you
        apply one.
      </p>
      <div role="radiogroup" aria-label="Way to adjust" class="grid gap-3 md:grid-cols-2">
        {suggestions.map((s, i) => (
          <article
            key={s.kind}
            aria-label={s.title}
            data-selected={selected === s.kind ? '' : undefined}
            class={`${CARD} ${selected === s.kind ? CARD_SELECTED : CARD_PLAIN}`}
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
                role="radio"
                data-kind={s.kind}
                class={`${TOUCH_KEY} flex-1`}
                aria-checked={selected === s.kind}
                // Only the selected one is in the tab order; the arrow keys move between them.
                tabIndex={selected === s.kind ? 0 : -1}
                onClick={() => adjust.preview(s.kind)}
                onKeyDown={(e) => {
                  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
                  if (!step) return;
                  e.preventDefault();
                  const next = suggestions[(i + step + suggestions.length) % suggestions.length]!;
                  adjust.preview(next.kind);
                  e.currentTarget
                    .closest('[role="radiogroup"]')
                    ?.querySelector<HTMLElement>(`[data-kind="${next.kind}"]`)
                    ?.focus();
                }}
              >
                Preview
              </button>
              {adjust.canApply.value && (
                <button
                  type="button"
                  class={`${TOUCH_KEY} flex-1`}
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
